const fs=require('node:fs'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const vps=process.env.V2_VPS==='true';
const dir=process.argv[2];
const {LAB_TOKEN,LAB_HOOK,V2_LIVE}=process.env;
assert(V2_LIVE==='true'&&LAB_TOKEN&&LAB_HOOK&&dir);
const creds=['backend','hook'].map((name,i)=>({id:'LabCred'+name,name,type:'httpHeaderAuth',
  data:{name:'x-workflow-token',value:i?LAB_HOOK:LAB_TOKEN}}));
const {expand,audit,credential,native}=require('./live-graph.cjs');
creds.push({...credential,type:'googlePalmApi',data:{host:'http://gateway:8080',apiKey:require('node:crypto').createHash('sha256').update('native:'+LAB_TOKEN).digest('hex')}});
const code=i=>'WF'+String(i).padStart(2,'0');
const id=i=>(i===3||i>=6?'LabGemini':'Demo')+code(i);
const flows=Array.from({length:10},(_,index)=>{
  const i=index+1;
  const file=fs.readdirSync('workflows').find(f=>f.startsWith(code(i)+' V2 '));
  const w=JSON.parse(fs.readFileSync('workflows/'+file));
  if(i===3||i>=6)assert.deepEqual(w,require('./scripts/build-ai-v2-workflows.cjs').build(i));
  return {...w,id:id(i),active:false};
});
const hook=flows[2].nodes.find(n=>n.id==='webhook');
for(const [index,w] of flows.entries()){
  const i=index+1,find=id=>w.nodes.find(n=>n.id===id);
  for(const n of w.nodes)if(n.type.endsWith('.scheduleTrigger'))delete w.connections[n.name];
  w.nodes=w.nodes.filter(n=>!n.type.endsWith('.scheduleTrigger'));
  if(i===1){
    const config=find('Configuration').parameters;
    config.jsCode=config.jsCode.replace("$('Refresh Schedule').isExecuted",'false');
    const yt=find('YouTube-Request');
    Object.assign(yt.parameters,{method:'POST',url:'http://gateway:8080/WF01',genericAuthType:'httpHeaderAuth',
      sendBody:true,specifyBody:'json',jsonBody:'={{ {executionId:String($execution.id),batchId:$json.batchId,taskKey:$json.taskKey,revision:$json.revision} }}'});
    yt.parameters.options.timeout=45000;
  }
  if(vps&&i===9)w.nodes=w.nodes.filter(n=>n.id!=='child');
  if([4,5,6].includes(i)||(vps&&i===10)){
    const entry=structuredClone(hook),target=find(i>=6?'prepare':'config');
    entry.name='LIVE '+code(i)+' Webhook';
    entry.parameters.path='demo-'+code(i).toLowerCase();
    if(i===10)target.parameters.jsonBody='={{ {key:$json.body.key,stage:9} }}';
    if(i<6)entry.parameters.responseMode='lastNode';
    entry.position=[target.position[0]-260,target.position[1]+230];
    w.nodes.push(entry);
    w.connections[entry.name]={main:[[{node:target.name,type:'main',index:0}]]};
  }
  for(const n of w.nodes){
    const webhook=n.type.endsWith('.webhook');
    if(webhook)n.webhookId=randomUUID();
    if(n.credentials&&n.type!==native)n.credentials={httpHeaderAuth:{id:creds[+webhook].id,name:creds[+webhook].name}};
    if(n.type.endsWith('.executeWorkflow'))n.parameters.workflowId.value=id(i+1);
    assert(!/fixture|synthetic|REMAP_|https:|localhost|Schedule/.test(JSON.stringify(n.parameters)));
  }
  expand(w,i);
  console.log(code(i),audit(w),"processing nodes,",w.nodes.filter(n=>n.type.endsWith(".code")).length,"Code");
}
for(const w of flows){
  for(const [from,edges] of Object.entries(w.connections)){
    assert(w.nodes.some(n=>n.name===from));
    for(const edge of edges.main.flat())assert(w.nodes.some(n=>n.name===edge.node));
  }
  for(const n of w.nodes){
    if(n.type.endsWith('.executeWorkflow'))assert(flows.some(child=>child.id===n.parameters.workflowId.value));
    if(n.type.endsWith('.httpRequest'))assert.equal(n.credentials.httpHeaderAuth.id,'LabCredbackend');
    if(n.type.endsWith('.webhook'))assert.equal(n.credentials.httpHeaderAuth.id,'LabCredhook');
  }
}
assert.equal(flows.flatMap(w=>w.nodes).filter(n=>n.type.endsWith('.webhook')).length,vps?6:5);
console.log('LIVE mapping OK: 10 workflows, '+(vps?6:5)+' webhooks, 6 Gemini nodes, no n8n schedules');
assert.equal(flows.flatMap(w=>w.nodes).filter(n=>n.parameters.url?.startsWith('http://gateway:')).length,1);
for(const [name,data] of Object.entries({flows,creds}))fs.writeFileSync(dir+'/'+name+'.json',JSON.stringify(data));
