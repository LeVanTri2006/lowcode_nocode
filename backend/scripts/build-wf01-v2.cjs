// Generates reviewable, inactive exports. Never connects to n8n.
const fs = require('node:fs');
const path = require('node:path');
const dir=path.resolve(__dirname,'../../workflows');
const original=JSON.parse(fs.readFileSync(path.join(dir,'WF01 - Competitor Data Collection - YouTube (1).json')));
const youtube=original.nodes.find(n=>n.name==='10- Get Video Details').credentials;
const backend=original.nodes.find(n=>n.name==='Webhook').credentials;
function node(name,type,parameters,x,y=0,extra={}){return {id:name.replace(/\W/g,'-'),name,type,typeVersion:type.endsWith('httpRequest')?4.2:type.endsWith('code')?2:1,position:[x,y],parameters,...extra};}
function http(name,method,url,body,x,google=false,extra={}){
 return node(name,'n8n-nodes-base.httpRequest',{method,url,authentication:'genericCredentialType',genericAuthType:google?'httpQueryAuth':'httpHeaderAuth',...(body?{sendBody:true,specifyBody:'json',jsonBody:body}:{}),options:{timeout:20000,...(google?{redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true}}}:{})}},x,0,{credentials:google?youtube:backend,...(!google?{retryOnFail:true,maxTries:3,waitBetweenTries:2000}:{}),...extra});
}
const base="$('Configuration').first().json.backendBase";
const id="$('Configuration').first().json.batchId";
const next="$('Next Task').last().json.data";
const wf02={id:'wf02-v2-core',name:'WF02 V2 Core - Validate and Persist',active:false,nodes:[node('Input','n8n-nodes-base.executeWorkflowTrigger',{inputSource:'passthrough'},0),http('Validate and Persist','POST',`={{${base} + '/api/collection-runs/' + ${id} + '/wf02'}}`,`={{$json}}`,240)],connections:{Input:{main:[[{node:'Validate and Persist',type:'main',index:0}]]}},settings:{executionOrder:'v1'}};
// Subworkflow receives its own configuration explicitly, avoiding cross-workflow node references.
wf02.nodes[1].parameters.url="={{$json.backendBase + '/api/collection-runs/' + $json.batchId + '/wf02'}}";
const nodes=[
 node('Manual','n8n-nodes-base.manualTrigger',{},0),
 node('Webhook V2','n8n-nodes-base.webhook',{httpMethod:'POST',path:'wf01-v2/collect',authentication:'headerAuth',responseMode:'onReceived',options:{}},0,200,{typeVersion:2,credentials:backend,webhookId:'wf01-v2-core'}),
 node('Refresh Schedule','n8n-nodes-base.scheduleTrigger',{rule:{interval:[{field:'hours',hoursInterval:3}]}},0,400,{disabled:true,typeVersion:1.2}),
 node('Configuration','n8n-nodes-base.code',{jsCode:`const p=$json.body ?? $json; const manualBatchId=''; const scheduled=$('Refresh Schedule').isExecuted; const batchId=p.batchId || manualBatchId || (scheduled ? 'wf01-refresh-'+Math.floor(Date.now()/10800000) : ''); if(!batchId) throw new Error('Set a stable batchId in request body or manualBatchId before running. Reuse it for retries.'); return [{json:{backendBase:'http://backend:3000',batchId,mode:p.mode || 'refresh',limit:p.limit ?? 120,competitorId:p.competitorId}}];`},250),
 http('Begin Batch','POST',`={{${base} + '/api/collection-runs'}}`,`={{$('Configuration').first().json}}`,500),
 http('Next Task','GET',`={{${base} + '/api/collection-runs/' + ${id} + '/next'}}`,null,750),
 node('Dispatch','n8n-nodes-base.code',{jsCode:`return [{json:{...$json.data,attempt:0}}];`},1000),
 node('Has Task','n8n-nodes-base.if',{conditions:{boolean:[{value1:'={{$json.done}}',value2:false}]}},1250),
 http('YouTube Request','GET',"={{ (() => { const u=$json.url; if(typeof u !== 'string' || !/^https:\\/\\/www\\.googleapis\\.com\\/youtube\\/v3\\/(channels|playlistItems|videos)\\?[^#]*$/.test(u)) throw new Error('Untrusted YouTube URL'); return u; })() }}",null,1500,true,{onError:'continueRegularOutput'}),
 node('Retry Decision','n8n-nodes-base.code',{jsCode:`const task=$('Dispatch').last().json; const previous=$('Retry Decision').isExecuted ? $('Retry Decision').last().json : null; const attempt=previous?.revision===task.revision ? previous.attempt+1 : 1; const status=Number($json.statusCode || ($json.error ? 503 : 200)); const response=$json.body || $json; const quota=status===403 && (response.error?.errors || []).some(e=>e.reason==='quotaExceeded'); const retry=!quota && [429,500,502,503,504].includes(status) && attempt<=3; return [{json:{...task,attempt,status,response,observedAt:new Date().toISOString(),retry,failed:status>=400,reason:quota?'quota':'error',delay:Math.max(2**attempt,Math.min(60,Number($json.headers?.['retry-after'])||0))}}];`},1750),
 node('Should Retry','n8n-nodes-base.if',{conditions:{boolean:[{value1:'={{$json.retry}}',value2:true}]}},2000),
 node('Backoff','n8n-nodes-base.wait',{amount:'={{$json.delay}}',unit:'seconds'},2250,-200,{typeVersion:1.1,webhookId:'wf01-v2-backoff'}),
 node('Failed','n8n-nodes-base.if',{conditions:{boolean:[{value1:'={{$json.failed}}',value2:true}]}},2250),
 http('Pause Batch','POST',`={{${base} + '/api/collection-runs/' + ${id} + '/pause'}}`,'={{ {reason:$json.reason} }}',2500),
 node('Prepare WF02','n8n-nodes-base.code',{jsCode:`return [{json:{...$json,backendBase:${base},batchId:${id}}}];`},2500,200),
 node('WF02 Validate and Persist','n8n-nodes-base.executeWorkflow',{workflowId:{__rl:true,value:'wf02-v2-core',mode:'id'},workflowInputs:{mappingMode:'passThrough',value:{}},options:{waitForSubWorkflow:true}},2750,200,{typeVersion:1.2}),
];
const connections={};function link(a,b,out=0){connections[a]??={main:[]};connections[a].main[out]??=[];connections[a].main[out].push({node:b,type:'main',index:0});}
link('Manual','Configuration');link('Webhook V2','Configuration');link('Refresh Schedule','Configuration');link('Configuration','Begin Batch');link('Begin Batch','Next Task');link('Next Task','Dispatch');link('Dispatch','Has Task');link('Has Task','YouTube Request');link('YouTube Request','Retry Decision');link('Retry Decision','Should Retry');link('Should Retry','Backoff');link('Backoff','YouTube Request');link('Should Retry','Failed',1);link('Failed','Pause Batch');link('Failed','Prepare WF02',1);link('Prepare WF02','WF02 Validate and Persist');link('WF02 Validate and Persist','Next Task');
for(const [file,wf] of [['WF01 V2 Core.json',{name:'WF01 V2 Core - YouTube Collection',active:false,nodes,connections,settings:{executionOrder:'v1'}}],['WF02 V2 Core.json',wf02]])fs.writeFileSync(path.join(dir,file),JSON.stringify(wf,null,2)+'\n');
console.log('Generated two inactive exports. No n8n connection made.');
