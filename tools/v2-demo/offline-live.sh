#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
python3 -B live.py plan
for file in *.cjs; do node --check "$file"; done
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 -B -c 'from context import *; import sys; context(Path(sys.argv[1]),live=True)' "$tmp"
root=$(cd ../.. && pwd)
cd "$tmp"
ln -s "$root/backend/node_modules" app/node_modules
ln -s "$root/frontend/node_modules" ui/node_modules
ln -s app backend
npm --prefix app run build
npm --prefix ui run build
cp *.cjs app/
cp -r workflows app/
cd app
mkdir import
V2_LIVE=true LAB_TOKEN=offline LAB_HOOK=probe node prepare.cjs import
mkdir vps-import
V2_VPS=true V2_LIVE=true LAB_TOKEN=offline LAB_HOOK=probe node prepare.cjs vps-import
node --check smoke.cjs
node <<'JS'
const assert=require('node:assert/strict');
const {permits}=require('./dist/services/live-v2');
const {reserve,youtube,gemini}=require('./gateway.cjs');
const flows=require('./import/flows.json');
const {labelOutcome}=require("./dist/services/ai-v2");
assert.equal(labelOutcome({content:{parts:[{text:JSON.stringify({insufficient:true})}]}}).state,"INSUFFICIENT");
assert.equal(labelOutcome({insufficient:true,topic:"x"}).state,"INVALID");
assert.equal(labelOutcome({content:{parts:[{text:"{"}]}}).state,"INVALID");
const wf03=flows.find(w=>w.id==="LabGeminiWF03");
assert.equal(require("./live-graph.cjs").separateReview(wf03),false);
assert.deepEqual(wf03.connections["Can operator classify video?"].main.map(a=>a[0].node),["Return video for manual review","Report rejected AI result"]);
const env=process.env;
Object.assign(env,{V2_LIVE:'true',LIVE_CHANNEL:'UC'+'x'.repeat(22),LIVE_EXPIRES:String(Date.now()+60000),
  ANALYTICS_V2_DEMO:'false',YOUTUBE_RETENTION_APPROVED:'false',YOUTUBE_DERIVED_METRICS_APPROVED:'false',LIVE_GEMINI_APPROVED:'false'});
assert(!permits('raw'));
env.YOUTUBE_RETENTION_APPROVED='true';
assert(permits('raw')&&!permits('derived')&&!permits('ai'));
const {aiEnabled}=require('./gateway.cjs');
const flags={retention:true,expires:Date.now()+60000,transfer:false,derived:false};
assert(!aiEnabled(flags));
env.LIVE_LOCAL_WEB='true';
assert(permits('derived')&&permits('ai')&&aiEnabled({...flags,localWeb:true}));
assert(!aiEnabled({...flags,localWeb:true,expires:0}));
assert(!aiEnabled({...flags,localWeb:true,retention:false}));
env.YOUTUBE_RETENTION_APPROVED='false';
assert(!permits('ai'));
env.YOUTUBE_RETENTION_APPROVED='true';
delete env.LIVE_LOCAL_WEB;
env.YOUTUBE_DERIVED_METRICS_APPROVED='true';
assert(permits('derived')&&!permits('ai'));
env.LIVE_GEMINI_APPROVED='true';
assert(permits('ai'));
env.ANALYTICS_V2_DEMO='true';
assert(!permits('raw'));
env.ANALYTICS_V2_DEMO='false';env.LIVE_EXPIRES='0';
assert(!permits('ai'));
assert.throws(()=>youtube('https://www.googleapis.com/youtube/v3/playlistItems?maxResults=6&playlistId=x',env.LIVE_CHANNEL));
assert.throws(()=>youtube('https://example.org/youtube/v3/channels',env.LIVE_CHANNEL));
assert.throws(()=>reserve([{workflow:'WF01',key:'a',state:'RESERVED'}],'WF01','a'),/DUPLICATE/);
assert.throws(()=>reserve([{workflow:'WF06',key:'a',state:'RESERVED'}],'WF06','b'),/QUOTA_LOCKED/);
const rejection=[{workflow:'WF06',scope:'all-1-2',key:'a',state:'RESERVED'},{workflow:'WF06',scope:'all-1-2',key:'a',state:'HTTP_400',http:400}];
reserve(rejection,'WF06','a',true,'all-1-2');
assert.throws(()=>reserve(rejection,'WF06','a',true,'channel-1'),/INVALID_RETRY/);
assert.throws(()=>reserve(rejection,'WF06','b',true,'all-1-2'),/INVALID_RETRY/);
rejection.push({...rejection[0],retry:true});
assert.throws(()=>reserve(rejection,'WF06','a',true,'all-1-2'),/RETRY_QUOTA_LOCKED/);
const attempts=Array.from({length:5},(_,i)=>({workflow:'WF03',key:String(i),state:'RESERVED'}));
attempts.push({workflow:'WF03',state:'RECEIVED',http:200,key:'4'});
assert.throws(()=>reserve(attempts,'WF03','4'),/QUOTA_LOCKED/);
assert.throws(()=>reserve(attempts,'WF03','0',true),/INVALID_RETRY/);
reserve(attempts,'WF03','4',true);
attempts.push({workflow:'WF03',key:'4',state:'RESERVED',retry:true});
assert.throws(()=>reserve(attempts,'WF03','4',true),/RETRY_QUOTA_LOCKED/);
const {nativeRequest}=require('./gateway.cjs');
const {native,audit}=require('./live-graph.cjs');
assert.equal(flows.flatMap(w=>w.nodes).filter(n=>n.type===native).length,6);
for(const w of flows){
  audit(w);
  for(const n of w.nodes){
    if(n.parameters.jsCode)new Function('$json','$execution','$',n.parameters.jsCode);
    if(n.type!==native)continue;
    const workflow=w.id.slice(-4),model='gemini-3.5-flash-lite';
    const claim={workflow,model,prompt:JSON.stringify(workflow==='WF03'?{platform:'youtube',title:'test'}:{workflow,facts:[1]})};
    const bind=w.nodes.find(n=>n.name==='Bind execution to request');
    const job={...claim,taskKey:'a'.repeat(64),leaseToken:'offline',state:'PROCESSING'};
    const request=Function('$json','$execution','$',bind.parameters.jsCode)(claim,{id:1},()=>({item:{json:job}})).json;
    const input=nativeRequest({contents:[{parts:[{text:request.transport}]}]});
    assert.equal(input.workflow,workflow);assert.equal(input.executionId,'1');
    assert.throws(()=>gemini(workflow,{model,body:{}},claim),/PAYLOAD_MISMATCH/);
  }
}
console.log('Policy, scope, duplicate, quota and native node checks OK (offline)');
JS
node <<'JS'
const {trendReport}=require('./dist/services/trends-v2');
const {snapshot}=require('./dist/services/insights');
const {stagePrompt}=require('./dist/services/ai-v2');
const assert=require('node:assert/strict');
Object.assign(process.env,{V2_LIVE:'true',LIVE_LOCAL_WEB:'true',LIVE_CHANNEL:'UC'+'X'.repeat(22),LIVE_EXPIRES:String(Date.now()+90000),YOUTUBE_RETENTION_APPROVED:'true'});
const end=Date.UTC(2026,11,26);
const video={platform:'youtube',competitorId:1,id:1,title:'offline unit test',url:'',publishedAt:new Date(end-86400000),comparisonGroupSource:'manual',comparisonGroup:'test',aiAnalysis:{id:1,topic:'test'},socialMetrics:[]};
const build=(confirmed,pilot)=>snapshot(trendReport([video],7,end,undefined,confirmed,false,true,pilot));
assert.equal(build({},true).facts.length,0);
assert.equal(build({1:'test'},false).facts.length,0);
const manual=snapshot(trendReport([{...video,aiAnalysis:null,manualTopic:"test"}],7,end,undefined,{},false,true,true));
assert.equal(manual.facts.length,1);assert.equal(manual.facts[0].growth,null);
const data=build({1:'test'},true);
assert.equal(data.facts[0].growth,null);assert.equal(data.facts[0].highlighted,false);assert.equal(data.facts[0].status,'insufficient');
for(let i=6;i<=10;i++)assert.equal(stagePrompt(data,i,'test').facts.length,1);
console.log('Descriptive workflow tests OK');
JS

node <<'JS'
const assert=require('node:assert/strict');
const {prepareLabels,taskKey}=require('./dist/services/ai-v2');
const {pendingLabels}=require('./dist/routes/ai-v2');
process.env.V2_LIVE='true';
process.env.WF03_V2_MODEL='offline';
const video={id:5,platform:'youtube',title:'offline'};
const input=prepareLabels(video,'offline');
const task={input,key:taskKey(input)};
const db={aiTaskV2:{findFirst:async()=>task},socialContent:{findFirst:async()=>video}};
(async()=>{
  assert.deepEqual(await pendingLabels(db),[{id:5}]);
  video.title='changed';
  assert.deepEqual(await pendingLabels(db),[]);
  console.log('WF03 selected retry and revision check OK');
})().catch(e=>{console.error(e);process.exitCode=1});
JS
node <<'NODE'
const assert=require('node:assert/strict');
const {scopeChannels}=require('./live-graph.cjs');
const {reserve}=require('./gateway.cjs');
const workflows=require('./import/flows.json');
const {trendReport}=require('./dist/services/trends-v2');
const {stagePrompt}=require('./dist/services/ai-v2');
const {snapshot}=require('./dist/services/insights');
const {collectionService}=require('./dist/services/collection');
const primary='UC'+'A'.repeat(22),second='UC'+'B'.repeat(22);
Object.assign(process.env,{V2_LIVE:'true',LIVE_LOCAL_WEB:'true',LIVE_CHANNEL:primary,LIVE_EXPIRES:String(Date.now()+90000),YOUTUBE_RETENTION_APPROVED:'true'});
for(const wf of workflows)assert.equal(scopeChannels(wf),false);
for(const i of [4,5]){
  const scope=workflows[i-1].nodes.find(n=>n.id==='scope');
  const validate=Function('$json',scope.parameters.jsCode);
  const rows=Array.from({length:10},(_,n)=>({id:n+1,competitorId:n<5?1:2}));
  const input={success:true,data:{source:'youtube',derivedMetricsAllowed:true,rows}};
  assert.equal(validate(input).json.rows.length,10);
  rows[5].competitorId=1;
  assert.throws(()=>validate(input),/INVALID_CHANNEL/);
}
for(const workflow of ['WF01','WF03']){
  const old=Array.from({length:5},(_,i)=>({key:String(i),workflow,state:'RESERVED'}));
  assert.throws(()=>reserve(old,workflow,'new',false,primary,primary),/QUOTA_LOCKED/);
  reserve(old,workflow,'new',false,second,primary);
  old.push({scope:second,key:'new',workflow,state:'RESERVED'});
  assert.throws(()=>reserve(old,workflow,'new',false,second,primary),/DUPLICATE/);
}
const end=Date.UTC(2026,11,26);
const videos=[1,2].map(id=>({id,competitorId:id,platform:'youtube',competitor:{name:'channel '+id},title:'test',url:'',publishedAt:new Date(end-86400000),comparisonGroup:'same',comparisonGroupSource:'manual',manualTopic:'topic',socialMetrics:[]}));
const build=channel=>snapshot(trendReport(videos,7,end,channel,{},false,true,true),false,channel);
const oldPost={...videos[0],publishedAt:new Date('2020-03-01'),socialMetrics:[
  {id:1,capturedAt:new Date('2021-03-01'),views:123,likes:0,likesMissing:true,comments:0}
]};
const quick=(v,at=end)=>snapshot(trendReport([v],7,at,1,{},false,true,true,true),false,1);
const first=quick(oldPost);
assert.equal(first.period.mode,'quick');
assert.equal(first.facts.length,1);
assert.equal(first.facts[0].growth,null);
assert.equal(first.facts[0].videos[0].latest.likes,null);
assert.equal(first.facts[0].videos[0].latest.delta,null);
assert.equal(first.key,quick(oldPost,end+86400000).key);
assert.equal(quick({...oldPost,manualTopic:undefined}).facts.length,0);
assert.equal(quick({...oldPost,socialMetrics:[{...oldPost.socialMetrics[0],viewsMissing:true}]}).facts.length,0);
assert.equal(trendReport([oldPost],7,end,1,{},false,true).rows.length,0);
for(let stage=6;stage<=10;stage++)assert.match(stagePrompt(first,stage,'offline').facts[0].observation,/123/);
oldPost.socialMetrics.push({id:2,capturedAt:new Date('2021-03-01T03:00:00Z'),views:150});
const secondReading=quick(oldPost);
assert.notEqual(first.key,secondReading.key);
assert.equal(secondReading.facts[0].videos[0].latest.delta,27);
assert.equal(secondReading.facts[0].videos[0].latest.hours,3);
console.log('Quick evidence, historical isolation, midnight stability and WF06–10 prompts OK');
const all=build(),single=build(2);
assert.equal(all.facts.length,2);
assert.equal(single.facts.length,1);
assert.equal(single.facts[0].scope.channel,2);
assert.notEqual(all.key,single.key);
for(let i=6;i<=10;i++){
  assert.equal(stagePrompt(single,i,'offline').channel,2);
  assert.deepEqual(stagePrompt(all,i,'offline').facts.map(f=>f.channelId),[1,2]);
}
const channels=[{id:1,channelId:primary},{id:2,channelId:second}];
let run;
const store={$transaction:fn=>fn(store),$executeRaw:async()=>{},competitor:{findMany:async({where})=>channels.filter(c=>!where.id||c.id===where.id)},
  collectionRun:{findUnique:async()=>null,count:async()=>0,create:async({data})=>run=data},
  socialContent:{count:async()=>0,findMany:async()=>[]}};
(async()=>{
  const service=collectionService(store);
  const params={batchId:'test-offline',competitorId:0,mode:'refresh',limit:5};
  await service.begin(params);
  assert.deepEqual(run.state.tasks.map(t=>t.channel),[1,2]);
  await service.begin({...params,competitorId:2});
  assert.deepEqual(run.state.tasks.map(t=>t.channel),[2]);
  process.env.LIVE_LOCAL_WEB='false';
  await assert.rejects(service.begin(params));
  await assert.rejects(service.begin({...params,competitorId:2}),/LIVE_CHANNEL/);
  console.log('Multi-channel offline checks OK');
})().catch(e=>{console.error(e);process.exitCode=1});
NODE
node <<'JS'
const assert=require('node:assert/strict');
const {aiV2Routes}=require('./dist/routes/ai-v2');
const {claimTask}=require('./dist/services/ai-v2');
Object.assign(process.env,{V2_LIVE:'true',LIVE_LOCAL_WEB:'true',WF03_V2_MODEL:'offline'});
const rows=new Map();
const db={
  socialContent:{findUnique:async({where:{id}})=>({id,platform:'youtube',title:'offline '+id,aiAnalysis:null})},
  aiTaskV2:{
    createMany:async({data:[row]})=>{if(!rows.has(row.key))rows.set(row.key,row)},
    updateMany:async({where,data})=>{
      const row=rows.get(where.key);
      if(!row||row.state!==where.state)return {count:0};
      Object.assign(row,data);
      return {count:1};
    },
    findUnique:async({where})=>rows.get(where.key)
  }
};
const handler=aiV2Routes(db).stack.find(l=>l.route?.path==='/internal/wf03/prepare').route.stack[0].handle;
async function prepare(id){
  let status=200,value;
  await handler({body:{id}},{status(n){status=n;return this},json(data){value=data}},err=>{throw err});
  return {status,value};
}
(async()=>{
  const before=Date.now();
  for(let id=11;id<=15;id++){
    const {status,value}=await prepare(id);
    assert.equal(status,200);
    assert.equal(value.shouldCall,true);
    const expiry=+rows.get(value.taskKey).leaseUntil;
    assert(expiry>=before+300000&&expiry<=Date.now()+300000);
  }
  assert.equal(rows.size,5);
  assert.equal((await prepare(11)).status,409);
  await assert.rejects(claimTask(db.aiTaskV2,{},Date.now(),300001),/Invalid lease/);
  console.log('WF03 multi-channel prepare: five claims OK, duplicate and excessive lease rejected');
})().catch(e=>{console.error(e);process.exitCode=1});
JS
node <<'JS'
const assert=require('node:assert/strict');
const {prisma}=require('./dist/prisma/client');
const {setSchedule,scheduleStatus,startScheduler}=require('./dist/services/wf03-schedule');
Object.assign(process.env,{V2_LIVE:'true',LIVE_LOCAL_WEB:'true',LIVE_CHANNEL:'UC'+'A'.repeat(22),LIVE_EXPIRES:String(Date.now()+90000),YOUTUBE_RETENTION_APPROVED:'true',WF03_V2_ENABLED:'true',WF03_V2_MODEL:'offline',ANALYTICS_V2_DEMO:'false'});
let row,timer,checks=0;
global.setInterval=(fn,ms)=>{assert.equal(ms,30000);timer=fn;return {unref(){}}};
prisma.workflowLog.findFirst=async({where})=>row?.workflowName===where.workflowName?row:null;
prisma.workflowLog.create=async({data})=>row={...data,id:1};
prisma.workflowLog.updateMany=async({data})=>{Object.assign(row,data);checks++;return {count:1}};
prisma.workflowLog.update=async({data})=>Object.assign(row,data);
global.fetch=async()=>{throw Error('offline')};
(async()=>{
  startScheduler();
  await timer();
  assert.equal(checks,0);
  await setSchedule(true);
  await timer();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(checks,1);
  assert.equal(+(await scheduleStatus()).next-row.startedAt.getTime(),10800000);
  await timer();
  assert.equal(checks,1);
  await setSchedule(false);
  await timer();
  assert.equal(checks,1);
  assert.equal((await scheduleStatus()).enabled,false);
  const {measurements}=require('./dist/services/wf03-schedule');
  process.env.WF01_V2_ENABLED='true';
  const {nextMeasurement}=require('./dist/services/collection');
  const now=new Date();
  assert.equal(+nextMeasurement(new Date(+now-30*86400000),now)-now,10800000);
  prisma.competitor.findMany=async()=>[{id:1,channelId:process.env.LIVE_CHANNEL}];
  prisma.socialContent.findMany=async()=>[{nextMetricAt:new Date(Date.now()-1)}];
  global.fetch=async()=>({ok:true,json:async()=>({rows:[],caps:{WF01:5}})});
  prisma.collectionRun.count=async()=>0;
  prisma.collectionRun.findUnique=async()=>({status:'COMPLETED'});
  const calls=[];
  const hooks=require('./dist/services/n8nWebhook');
  hooks.validateN8nWebhookConfig=()=>({url:'offline',token:'offline'});
  hooks.dispatchN8nWebhook=async(code)=>calls.push(code);
  await setSchedule(true,measurements);
  await timer();
  assert.equal(checks,2);
  assert.deepEqual(calls,['WF01','WF04','WF05']);
  assert.equal(+(await scheduleStatus(measurements)).next-row.finishedAt.getTime(),10800000);
  await timer();
  assert.equal(checks,2);
  await setSchedule(false,measurements);
  console.log('Three-hour measurements and WF03 opt-in, first check, cooldown and stop OK');
})().catch(e=>{console.error(e);process.exitCode=1});
JS
node <<'JS'
const assert=require('node:assert/strict');
const {windows,htmlReport}=require('./dist/services/vps-cycle');
const {dailyRows}=require('./gateway.cjs');
const {permits,multiChannel}=require('./dist/services/live-v2');
const wf=require('./vps-import/flows.json');
assert(!wf[8].nodes.some(n=>n.type.endsWith('.executeWorkflow')));
assert(wf[9].nodes.some(n=>n.type.endsWith('.webhook')&&n.parameters.path==='demo-wf10'&&n.parameters.authentication==='headerAuth'));
assert.equal(wf[9].nodes.find(n=>n.id==='prepare').parameters.jsonBody,'={{ {key:$json.body.key,stage:9} }}');
for(const i of [6,7,8])assert(wf[i-1].nodes.some(n=>n.parameters.workflowId?.value===wf[i].id));
const ts=t=>Date.parse('2026-12-25T'+t+':00+07:00');
assert.equal(windows(ts('06:59')).report,false);
assert.equal(windows(ts('07:00')).report,true);
for(const hour of ['00','06','12','18'])assert.equal(+windows(ts(hour+':30')).slot,ts(hour+':30'));
assert.equal(+windows(ts('07:00')).day,ts('00:00'));
assert.equal(dailyRows([{at:new Date(ts('00:00')-1).toISOString()},{at:new Date(ts('00:00')).toISOString()}],ts('00:00')).length,1);
Object.assign(process.env,{V2_LIVE:'true',V2_VPS:'true',LIVE_LOCAL_WEB:'true',LIVE_CHANNEL:'UC'+'x'.repeat(22),LIVE_EXPIRES:String(Date.now()+60000),YOUTUBE_RETENTION_APPROVED:'true',YOUTUBE_DERIVED_METRICS_APPROVED:'false',LIVE_GEMINI_APPROVED:'false'});
assert(multiChannel()); assert(!permits('derived'));assert(!permits('ai'));
const html=htmlReport({key:'abc',period:{},facts:[{scope:{channelName:'<img>'},observation:'test'}],opportunities:[],risks:[],tasks:[]},'25/12',[]);
assert(html.includes('&lt;img&gt;')&&!html.includes('<img>'));
console.log('VPS chain split, approval gates, quota rollover, daily report window and PDF escaping OK');
JS
node <<'JS'
const assert=require('node:assert/strict');
const {prisma}=require('./dist/prisma/client');
const {strategy}=require('./dist/services/vps-cycle');
const {stagePrompt,taskKey}=require('./dist/services/ai-v2');
const hooks=require('./dist/services/n8nWebhook');
const logs=[],calls=[],files=[];
let clock=Date.parse('2026-12-25T06:30:00+07:00');
Date.now=()=>clock;
Object.assign(process.env,{V2_LIVE:'true',V2_VPS:'true',LIVE_CHANNEL:'UC'+'x'.repeat(22),LIVE_EXPIRES:String(clock+86400000),YOUTUBE_RETENTION_APPROVED:'true',YOUTUBE_DERIVED_METRICS_APPROVED:'true',LIVE_GEMINI_APPROVED:'true',WF10_V2_MODEL:'offline'});
const data={key:'test',source:'youtube',derivedMetricsAllowed:true,config:{channel:'all'},rows:[],period:{mode:'quick'},facts:[{scope:{channelName:'a'},topic:'a',factId:'f',findingId:'i',observation:'a'}],tasks:[],opportunities:[],risks:[]};
const job=stagePrompt(data,10,'offline');
require('./dist/services/insights').liveSnapshot=async()=>data;
prisma.workflowLog.findFirst=async({where})=>logs.find(l=>l.workflowName===where.workflowName&&l.startedAt>=where.startedAt.gte);
prisma.workflowLog.create=async({data})=>{const l={...data,id:logs.length,startedAt:new Date(clock)};logs.push(l);return l};
prisma.workflowLog.update=async()=>({});
prisma.aiTaskV2.count=async()=>0;
prisma.report.findFirst=async()=>files[0];
prisma.report.create=async({data})=>files.push(data);
prisma.aiTaskV2.findMany=async()=>[{input:{},evidenceKey:data.key}];
prisma.insightSnapshot.findUnique=async()=>({key:data.key,payload:data});
let ready=false;
prisma.aiTaskV2.findUnique=async({where})=>{
 assert.equal(where.key,taskKey(job));
 return ready?{state:'READY',result:{schemaVersion:1,entries:[{factId:'f',findingId:'i',text:job.phrases[0]}]}}:null;
};
hooks.dispatchN8nWebhook=async(code)=>calls.push(code);
(async()=>{
 await strategy(); await strategy();
 assert.deepEqual(calls,['WF06']);
 clock+=1800000;
 await strategy();await strategy();
 assert.deepEqual(calls,['WF06','WF10']);
 assert.equal(files.length,0);
 clock+=5.5*3600000;
 await strategy();
 assert.deepEqual(calls,['WF06','WF10','WF06']);
 console.log('VPS dispatch once per slot and wait for validated WF10 before PDF OK');
})().catch(e=>{console.error(e);process.exitCode=1});
JS
