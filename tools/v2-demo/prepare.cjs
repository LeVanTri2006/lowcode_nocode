const fs=require('node:fs'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const dir=process.argv[2];
assert(process.env.LAB_TOKEN && process.env.LAB_HOOK && dir);
for(const script of ['fixture','live']){
  execFileSync(process.execPath,['scripts/ai-lab/'+script+'.cjs','prepare',dir],{stdio:'inherit'});
}
const flows=JSON.parse(fs.readFileSync(dir+'/flows.json'));
const hook=flows.find(w=>w.id==='LabGeminiWF03').nodes.find(n=>n.id==='webhook');
const key=require('./dist/services/insights').demoSnapshot(7).key;
const name=i=>'WF'+String(i).padStart(2,'0');
for(const i of [5,4,2,1]){
  const file=fs.readdirSync('workflows').find(f=>f.startsWith(name(i)+' V2 '));
  const w=JSON.parse(fs.readFileSync('workflows/'+file));
  w.id='Demo'+name(i);
  flows.push(w);
}
for(const w of flows){
  w.active=false;
  const i=Number(w.id.slice(-2));
  const find=id=>w.nodes.find(n=>n.id===id);
  if(i===1){
    find('Configuration').parameters.jsCode=find('Configuration').parameters.jsCode
      .replace('http://backend:3000','http://wf01-backend:3000')
      .replace("$('Refresh Schedule').isExecuted",'false');
    const yt=find('YouTube-Request');
    yt.parameters.url="={{ 'http://fixture:8080/youtube/' + $json.url.split('/youtube/v3/')[1] }}";
    yt.parameters.genericAuthType='httpHeaderAuth';
    find('WF02-Validate-and-Persist').parameters.workflowId.value='DemoWF02';
  }
  for(const n of w.nodes){
    if(n.type.endsWith('.scheduleTrigger')){delete w.connections[n.name];continue}
    if(n.credentials){
      const h=n.type.endsWith('.webhook');
      n.credentials={httpHeaderAuth:h?{id:'LabCredhook',name:'hook'}:{id:'LabCredbackend',name:'backend'}};
    }
  }
  w.nodes=w.nodes.filter(n=>!n.type.endsWith('.scheduleTrigger'));
  if(i===2)continue;
  let entry=w.nodes.find(n=>n.type.endsWith('.webhook'));
  if(!entry){
    entry=structuredClone(hook);
    entry.name='DEMO '+name(i)+' Webhook';
    entry.parameters.path='demo-'+name(i).toLowerCase();
    const target=find(i<6?'config':'prepare');
    entry.position=[target.position[0]-260,target.position[1]+230];
    w.nodes.push(entry);
    let first=target;
    if(i>6){
      first={id:'snapshot',name:'Demo snapshot 7 days',type:'n8n-nodes-base.code',typeVersion:2,
        position:[target.position[0],target.position[1]+230],
        parameters:{jsCode:'return [{json:'+JSON.stringify({key,stage:i-1})+'}];'}};
      w.nodes.push(first);
      w.connections[first.name]={main:[[{node:target.name,type:'main',index:0}]]};
    }
    w.connections[entry.name]={main:[[{node:first.name,type:'main',index:0}]]};
  }
  entry.webhookId=randomUUID();
  if([4,5,7,8,9,10].includes(i))entry.parameters.responseMode='lastNode';
  assert(entry.parameters.authentication==='headerAuth' && entry.parameters.httpMethod==='POST');
}
assert.equal(new Set(flows.map(w=>w.id)).size,10);
for(const w of flows){
  for(const n of w.nodes){
    if(n.type.endsWith('.executeWorkflow'))assert(flows.some(c=>c.id===n.parameters.workflowId.value));
    if(n.parameters.url)assert(!/googleapis|https:|localhost|host\.docker/.test(n.parameters.url));
    if(n.credentials)assert(['LabCredbackend','LabCredhook'].includes(n.credentials.httpHeaderAuth.id));
  }
  for(const [from,edges] of Object.entries(w.connections)){
    assert(w.nodes.some(n=>n.name===from));
    for(const edge of edges.main.flat())assert(w.nodes.some(n=>n.name===edge.node));
  }
}
fs.writeFileSync(dir+'/flows.json',JSON.stringify(flows));
console.log('10 V2 workflows, 9 authenticated webhooks, no schedules');
