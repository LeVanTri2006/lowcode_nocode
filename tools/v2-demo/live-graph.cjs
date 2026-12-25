const assert=require('node:assert/strict');
const native='@n8n/n8n-nodes-langchain.googleGemini';
const credential={id:'LiveGeminiV2',name:'Gemini LIVE V2'};
const trigger=n=>/Trigger$|\.webhook$/.test(n.type);
function audit(w){
  const nodes=new Map(w.nodes.map(n=>[n.name,n]));
  const seen=new Set(),queue=w.nodes.filter(trigger).map(n=>n.name);
  while(queue.length){
    const name=queue.shift();
    if(seen.has(name))continue;
    const n=nodes.get(name);
    assert(n&&!n.disabled&&!/stickyNote|noOp|scheduleTrigger/.test(n.type),name);
    seen.add(name);
    for(const edge of w.connections[name]?.main.flat()??[])queue.push(edge.node);
  }
  assert.equal(seen.size,w.nodes.length,w.id);
  const count=w.nodes.filter(n=>!trigger(n)).length;
  assert(w.nodes.filter(n=>n.type.endsWith('.code')).length<=2,w.id);
  assert(count>=10,w.id);
  const gems=w.nodes.filter(n=>n.type===native);
  assert.equal(gems.length,/WF(03|0[6-9]|10)$/.test(w.id)?1:0);
  if(gems.length)assert.equal(gems[0].credentials.googlePalmApi.id,credential.id);
  return count;
}
const validateChannelRows=`const d=$json.data,r=d?.rows;
if(!$json.success||d?.source!=='youtube'||!d.derivedMetricsAllowed||!Array.isArray(r)||
 new Set(r.map(v=>v.id)).size!==r.length)throw Error('INVALID_SCOPE');
const counts=new Map();
for(const v of r){
 const id=v.competitorId;
 counts.set(id,(counts.get(id)||0)+1);
 if(!Number.isSafeInteger(id)||id<1||counts.get(id)>5)throw Error('INVALID_CHANNEL');
}
return {json:{rows:r}};`;
function expand(w,i){
  const wf=w.id.slice(-4),find=id=>w.nodes.find(n=>n.id===id);
  const backend='http://wf01-backend:3000/api/';
  const add=(id,name,type,typeVersion,parameters)=>{
    const node={id,name,type:'n8n-nodes-base.'+type,typeVersion,position:[0,0],parameters};
    w.nodes.push(node);
    return node;
  };
  const route=(from,...targets)=>{
    w.connections[find(from).name]={main:targets.map(id=>id?[{node:find(id).name,type:'main',index:0}]:[])};
  };
  const chain=(...ids)=>ids.slice(1).forEach((id,k)=>route(ids[k],id));
  const setParams=expr=>({mode:'raw',jsonOutput:'={{ JSON.stringify('+expr+') }}',options:{}});
  const set=(id,name,expr)=>add(id,name,'set',3.4,setParams(expr));
  const code=(id,name,jsCode)=>add(id,name,'code',2,{mode:'runOnceForEachItem',jsCode});
  const test=(id,name,expr)=>add(id,name,'if',2.2,{conditions:{
    options:{caseSensitive:true,typeValidation:'strict',version:2},
    conditions:[{id,leftValue:'={{ '+expr+' }}',rightValue:true,operator:{type:'boolean',operation:'true',singleValue:true}}],
    combinator:'and'},options:{}});
  const stop=(id,name,errorMessage)=>add(id,name,'stopAndError',1,{errorMessage});
  const http=(id,name,url,method='GET',jsonBody)=>{
    const n=add(id,name,'httpRequest',4.2,{method,url,authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',
      ...(jsonBody?{sendBody:true,specifyBody:'json',jsonBody}:{}),options:{timeout:20000,redirect:{redirect:{followRedirects:false}}}});
    n.credentials={httpHeaderAuth:{id:'LabCredbackend',name:'backend'}};
  };
  const drop=(...ids)=>{
    for(const id of ids)delete w.connections[find(id).name];
    w.nodes=w.nodes.filter(n=>!ids.includes(n.id));
  };
  if(i===1){
    drop('Should-Retry','Backoff');
    for(const [id,expr] of [['Dispatch','$json.data'],['Prepare-WF02',"{...$json,backendBase:$('Configuration').first().json.backendBase,batchId:$('Configuration').first().json.batchId}"]])
      Object.assign(find(id),{type:'n8n-nodes-base.set',typeVersion:3.4,parameters:setParams(expr)});
    delete w.connections['Retry Decision'];
    find('Retry-Decision').name='Classify YouTube response';
    route('YouTube-Request','Retry-Decision');
    find('Retry-Decision').parameters.jsCode=`const status=Number($json.statusCode||503),response=$json.body??$json;
return [{json:{...$('Dispatch').last().json,status,response,observedAt:new Date().toISOString(),
failed:status!==200,reason:status===429||response.error?.message==='QUOTA_LOCKED'?'quota':'error'}}];`;
    route('Retry-Decision','Failed');
    set('summary','Report completed batch','{batchId:$json.run.id,status:$json.run.status,stats:$json.run.stats}');
    route('Has-Task','YouTube-Request','summary');
    stop('paused','Report paused batch',"={{ 'WF01 paused: '+$('Classify YouTube response').last().json.reason }}");
    route('Pause-Batch','paused');
    find('summary').position=[1570,320];
    find('paused').position=[2760,-230];
    find('Pause-Batch').position=[2500,-230];
    return;
  }
  w.connections={};
  const start=id=>w.nodes.filter(trigger).forEach(n=>route(n.id,id));
  if(i===2){
    code('check','Validate batch and observations',`const x=$json;
if(!/^[A-Za-z0-9_-]{8,100}$/.test(x.batchId))throw Error('INVALID_BATCH');
const rows=x.response?.items;
const valid=Number.isSafeInteger(x.revision)&&x.revision>=0&&/^[a-f0-9]{64}$/.test(x.taskKey)
 && Date.parse(x.observedAt)<=Date.now()+60000 && x.status===200 && !x.failed
 && Array.isArray(rows)&&rows.length<=5;
return {json:{valid,batchId:x.batchId,revision:x.revision,taskKey:x.taskKey,observedAt:x.observedAt,response:x.response}};`);
    test('valid','Safe to persist?','$json.valid');
    http('pause','Pause invalid batch',"={{ 'http://wf01-backend:3000/api/collection-runs/'+$json.batchId+'/pause' }}",'POST','{"reason":"error"}');
    stop('invalid','Reject invalid observation','Invalid observation or batch checkpoint');
    find('Validate-and-Persist').parameters.url="={{ 'http://wf01-backend:3000/api/collection-runs/'+$json.batchId+'/wf02' }}";
    test('replay','Already committed?','$json.data.replay === true');
    set('duplicate','Return previous checkpoint',"{batchId:$json.data.run.id,revision:$json.data.run.state.revision,replay:true}");
    test('partial','Any rejected items?','$json.data.run.stats.invalid + $json.data.run.stats.unavailable > 0');
    set('issues','Return rejected records',"{batchId:$json.data.run.id,status:$json.data.run.status,stats:$json.data.run.stats,rejected:$json.data.outcomes.filter(v=>v.processing_status==='ignored_invalid')}");
    set('saved','Return saved video IDs',"{batchId:$json.data.run.id,status:$json.data.run.status,stats:$json.data.run.stats,videoIds:$json.data.outcomes.map(v=>v.social_content_id)}");
    start('check');route('check','valid');route('valid','Validate-and-Persist','pause');route('pause','invalid');
    route('Validate-and-Persist','replay');route('replay','duplicate','partial');route('partial','issues','saved');
  }else if(i===4||i===5){
    const perf=i===4;
    drop('config');
    if(perf)find('backend-analysis').parameters.url=backend+'analytics-v2/internal/performance';
    else{
      http('read','Read measurement intervals',backend+'analytics-v2/internal/monitoring');
      Object.assign(find('backend-analysis').parameters,{url:backend+'analytics-v2/monitoring/run',jsonBody:"={{ {thresholds:$('Read measurement intervals').first().json.data.thresholds} }}"});
    }
    const read=perf?'backend-analysis':'read';
    code('scope','Validate source and channel',validateChannelRows);
    test('available',perf?'Videos available?':'Two observations available?',perf?'$json.rows.length > 0':'$json.rows.some(v=>v.observationCount>=2)');
    set('empty','Report insufficient history',"{state:'INSUFFICIENT_HISTORY',message:'Chưa đủ dữ liệu quan sát.',videos:$json.rows.length}");
    add('split','Split videos','splitOut',1,{fieldToSplitOut:'rows',options:{}});
    set('project',perf?'Extract ranking fields':'Extract alert evidence',perf?
      '{id:$json.id,title:$json.title,views:$json.youtube.views,rankValue:$json.youtube.views??-1,multiplier:$json.derived.multiplier,reason:$json.derived.reason}':
      "{id:$json.id,alerts:$json.alerts,reason:$json.signals.views.reason,decreased:$json.signals.views.counterDecreased,priority:$json.alerts.some(a=>a.severity==='high')?2:($json.alerts.length?1:0)}");
    add('sort',perf?'Rank by observed views':'Prioritize urgent signals','sort',1,{sortFieldsUi:{sortField:[{fieldName:perf?'rankValue':'priority',order:'descending'}]},options:{}});
    add('collect','Collect ordered videos','aggregate',1,{aggregate:'aggregateAllItemData',destinationFieldName:'videos',options:{}});
    start(read);chain(read,'scope','available');route('available','split','empty');chain('split','project','sort','collect');
    if(perf){
      code('summary','Calculate coverage and outliers',`const rows=$json.videos;
const ranking=rows.filter(v=>v.views!=null).map(({rankValue,...v})=>v);
const comparable=ranking.filter(v=>v.multiplier!=null);
return {json:{ranking,missing:rows.filter(v=>v.views==null).map(v=>v.id),comparable:comparable.length,
outliers:comparable.filter(v=>v.multiplier>=2).map(v=>v.id),excluded:rows.filter(v=>v.reason).map(v=>({id:v.id,reason:v.reason}))}};`);
      test('baseline','Comparable sample?','$json.comparable > 0');
      set('limited','Report observed views only',"{state:'INSUFFICIENT_SAMPLE',ranking:$json.ranking,missing:$json.missing,excluded:$json.excluded,message:'Có số lượt xem của '+$json.ranking.length+' video. Chưa đủ mẫu so sánh.'}");
      set('report','Report above baseline videos',"{...$json,state:'OBSERVED',message:'Có '+$json.comparable+' video đủ mẫu, '+$json.outliers.length+' video vượt chuẩn.'}");
      chain('collect','summary','baseline');route('baseline','report','limited');
    }else{
      test('alerts','Threshold crossed?','$json.videos.some(v=>v.alerts.length>0)');
      set('quiet','Report monitoring without alerts',"{state:'NO_ALERTS',videos:$json.videos,message:'Chưa có tín hiệu vượt ngưỡng.'}");
      code('audit','Reconcile database and signals',`const d=$json.data,videos=$('Collect ordered videos').first().json.videos;
if(!$json.success||d.created+d.deduplicated!==d.candidateCount)throw Error('SAVE_MISMATCH');
const changed=videos.reduce((n,v)=>n+v.alerts.length,0)!==d.candidateCount;
return {json:{...d,videos,state:changed?'OBSERVATIONS_CHANGED':'SAVED',message:'Đã lưu '+d.created+' cảnh báo, bỏ qua '+d.deduplicated+' bản trùng.'+(changed?' Số liệu đã thay đổi, hãy tải lại.':'')}};`);
      route('collect','alerts');route('alerts','backend-analysis','quiet');route('backend-analysis','audit');
    }
  }else{
    const g=find('gemini-'+wf.toLowerCase());
    g.credentials={googlePalmApi:credential};
    g.parameters.modelId={__rl:true,mode:'list',value:'models/gemini-3.5-flash-lite',cachedResultName:'gemini-3.5-flash-lite'};
    g.parameters.messages.values[0].content='={{$json.transport}}';
    if(i===3){start('list');chain('list','split','prepare')}else start('prepare');
    route('prepare','claim-gate');
    http('claim','Read active job from database',"={{ 'http://wf01-backend:3000/api/ai-v2/internal/claim/'+$json.taskKey }}");
    code('bind','Bind execution to request',`const job=$('Prepare ${wf} Gemini').item.json;
if($json.workflow!=='${wf}'||$json.model!==job.model||$json.prompt!==job.prompt||
 !job.leaseToken||job.state!=='PROCESSING'||!job.prompt||job.prompt.length>100000)throw Error('STALE_JOB');
const evidence=JSON.parse(job.prompt.split('\\n').at(-1));
if(${i===3?"!evidence.title||evidence.platform!=='youtube'":"evidence.workflow!=='"+wf+"'||!evidence.facts?.length"})throw Error('INVALID_EVIDENCE');
return {json:{transport:JSON.stringify({workflow:'${wf}',taskKey:job.taskKey,executionId:String($execution.id),model:job.model,prompt:job.prompt})}};`);
    set('skip','Report skipped generation',"{key:$json.key,stage:$json.stage,state:$json.state,reason:$json.reason??$json.state,result:$json.result}");
    test('saved','Result accepted by database?',"$json.state==='READY'");
    set('result',i===3?'Return proposal for review':i===10?'Return report references':'Return validated findings',
      "{key:$json.key,stage:$json.stage,analysisId:$json.analysisId,state:$json.state,result:$json.result,executionId:String($execution.id)}");
    stop('error','Report rejected AI result',"={{ '"+wf+" validation failed: '+$json.state }}");
    route('claim-gate','claim','skip');chain('claim','bind',g.id,'complete','saved');route('saved','result','error');
    if(find('child')){route('skip','child');route('result','child')}
  }
  if(i===3)separateReview(w);
  if(i===5)addAlertEmail(w);
  scopeChannels(w);
  const todo=w.nodes.filter(trigger).map((n,j)=>[n,0,j*200]),seen=new Set();
  while(todo.length){
    const [n,d,y]=todo.shift();
    if(seen.has(n.name))continue;
    seen.add(n.name);n.position=[d*245,y];
    for(const [b,edges] of (w.connections[n.name]?.main??[]).entries())
      for(const e of edges)todo.push([w.nodes.find(a=>a.name===e.node),d+1,y+b*240]);
  }
  if(find('child'))find('child').position=[Math.max(...w.nodes.map(n=>n.position[0]))+245,0];
}
  // Installed pilots use this same migration through the local editor API.
function separateReview(w){
  assert.equal(w.id,'LabGeminiWF03');
  const find=id=>w.nodes.find(n=>n.id===id);
  if(find('manual-review'))return false;
  const saved=find('saved'),error=find('error');
  assert(saved?.type.endsWith('.if')&&error?.type.endsWith('.stopAndError'));
  const edge=w.connections[saved.name].main[1];
  assert(edge.length===1&&edge[0].node===error.name);
  const gate=structuredClone(saved);
  gate.name='Can operator classify video?';
  gate.id='reviewable';
  gate.position=[...error.position];
  gate.parameters.conditions.conditions[0]={...gate.parameters.conditions.conditions[0],id:gate.id,
    leftValue:"={{ ['INVALID','INSUFFICIENT'].includes($json.state) }}"};
  const review={id:'manual-review',name:'Return video for manual review',type:'n8n-nodes-base.set',typeVersion:3.4,
    position:[gate.position[0]+245,gate.position[1]],parameters:{mode:'raw',options:{},
      jsonOutput:"={{ JSON.stringify({state:$json.state,contentId:$json.contentId,requiresReview:true,executionId:String($execution.id)}) }}"}};
  error.position=[gate.position[0]+245,gate.position[1]+240];
  w.nodes.push(gate,review);
  w.connections[gate.name]={main:[[{node:review.name,type:'main',index:0}],edge]};
  w.connections[saved.name].main[1]=[{node:gate.name,type:'main',index:0}];
  return true;
}
function addAlertEmail(w){
  assert.equal(w.id,'DemoWF05');
  const find=id=>w.nodes.find(n=>n.id===id);
  if(find('send-gmail-alert'))return false;
  const auditNode=find('audit');
  const alertsIf=find('alerts');
  assert(auditNode&&alertsIf);
  auditNode.parameters.jsCode=`const d=$json.data,videos=$('Collect ordered videos').first().json.videos;
if(!$json.success||d.created+d.deduplicated!==d.candidateCount)throw Error('SAVE_MISMATCH');
const changed=videos.reduce((n,v)=>n+v.alerts.length,0)!==d.candidateCount;
const cfg=d.alertEmail??{enabled:false,recipientEmail:'',minSeverity:'all'};
const fresh=(d.newAlerts??[]).filter(a=>cfg.minSeverity!=='high'||a.severity==='high');
const shouldEmail=Boolean(cfg.enabled&&cfg.recipientEmail&&fresh.length>0);
return {json:{...d,videos,shouldEmail,recipientEmail:cfg.recipientEmail??'',emailAlerts:fresh,executionId:String($execution.id),state:changed?'OBSERVATIONS_CHANGED':'SAVED',message:'Đã lưu '+d.created+' cảnh báo, bỏ qua '+d.deduplicated+' bản trùng.'+(changed?' Số liệu đã thay đổi, hãy tải lại.':'')}};`;
  const baseX=(auditNode.position?.[0]??0)+245, baseY=auditNode.position?.[1]??0;
  const gate=structuredClone(alertsIf);
  gate.id='email-gate';
  gate.name='New alerts to email?';
  gate.position=[baseX,baseY];
  gate.parameters.conditions.conditions[0]={...gate.parameters.conditions.conditions[0],id:'email-gate',leftValue:'={{ $json.shouldEmail === true }}'};
  const sendNode={
    id:'send-gmail-alert',name:'Send Gmail Alert',type:'n8n-nodes-base.httpRequest',typeVersion:4.2,
    position:[baseX+245,baseY],onError:'continueRegularOutput',
    credentials:{httpHeaderAuth:{id:'LabCredbackend',name:'backend'}},
    parameters:{method:'POST',url:'http://gateway:8080/alert-email',authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',
      sendBody:true,specifyBody:'json',
      jsonBody:"={{ JSON.stringify({executionId:$json.executionId,to:$json.recipientEmail,alerts:$json.emailAlerts,thresholds:$json.thresholds}) }}",
      options:{timeout:20000,redirect:{redirect:{followRedirects:false}}}}
  };
  const logNode={
    id:'log-email-delivery',name:'Record Gmail delivery log',type:'n8n-nodes-base.httpRequest',typeVersion:4.2,
    position:[baseX+490,baseY],onError:'continueRegularOutput',
    credentials:{httpHeaderAuth:{id:'LabCredbackend',name:'backend'}},
    parameters:{method:'POST',url:'http://wf01-backend:3000/api/analytics-v2/internal/alert-email-log',authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',
      sendBody:true,specifyBody:'json',
      jsonBody:"={{ JSON.stringify({sent:$json.sent===true,to:$json.to??$('Reconcile database and signals').first().json.recipientEmail,count:$json.count??$('Reconcile database and signals').first().json.emailAlerts.length,executionId:$('Reconcile database and signals').first().json.executionId,error:$json.error??null}) }}",
      options:{timeout:10000,redirect:{redirect:{followRedirects:false}}}}
  };
  const skipNode={
    id:'skip-email',name:'Skip email (no new alerts)',type:'n8n-nodes-base.set',typeVersion:3.4,
    position:[baseX+245,baseY+240],
    parameters:{mode:'raw',options:{},jsonOutput:"={{ JSON.stringify({state:$json.state,created:$json.created,deduplicated:$json.deduplicated,emailSent:false,message:$json.message}) }}"}
  };
  w.nodes.push(gate,sendNode,logNode,skipNode);
  w.connections[auditNode.name]={main:[[{node:gate.name,type:'main',index:0}]]};
  w.connections[gate.name]={main:[[{node:sendNode.name,type:'main',index:0}],[{node:skipNode.name,type:'main',index:0}]]};
  w.connections[sendNode.name]={main:[[{node:logNode.name,type:'main',index:0}]]};
  return true;
}
// Apply the same node parameters to a new import and an existing published pilot.
function scopeChannels(w){
  const i=Number(w.id.slice(-2));
  const before=JSON.stringify(w.nodes);
  const params=id=>w.nodes.find(n=>n.id===id).parameters;
  if([3,4,5].includes(i)){
    const read=params(i===3?'list':i===4?'backend-analysis':'read');
    const path=i===3?'ai-v2/internal/wf03/contents':'analytics-v2/internal/'+(i===4?'performance':'monitoring');
    read.url="={{ 'http://wf01-backend:3000/api/"+path+"' + ($json.body?.channel ? '?channel='+Number($json.body.channel) : '') }}";
  }
  if(i===4||i===5){
    params('scope').jsCode=validateChannelRows;
    const project=params('project');
    project.jsonOutput=project.jsonOutput.replace('{id:$json.id,','{competitorId:$json.competitorId,id:$json.id,');
    if(i===5)params('backend-analysis').jsonBody="={{ {thresholds:$('Read measurement intervals').first().json.data.thresholds,channel:$('Read measurement intervals').first().json.data.channel} }}";
  }
  if(i===6)params('prepare').jsonBody="={{ {days:7,...($json.body?.channel ? {channel:Number($json.body.channel)} : {})} }}";
  return before!==JSON.stringify(w.nodes);
}
module.exports={expand,audit,credential,native,separateReview,addAlertEmail,scopeChannels};
