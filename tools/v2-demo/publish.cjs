// Run inside the private app container. Owner password only via stdin.
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');
const base='http://engine:5678';
const headers={'browser-id':randomUUID(),origin:base,'content-type':'application/json'};
async function editor(path,body,method){
  const r=await fetch(base+'/rest/'+path,{headers,method:method||(body?'POST':'GET'),
    body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error(path+' HTTP '+r.status);
  const cookies=r.headers.getSetCookie().map(c=>c.split(';')[0]);
  if(cookies.length)headers.cookie=cookies.join('; ');
  const json=await r.json();
  return json.data??json;
}
async function main(){
  const {password,email}=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
  if((await editor('settings')).userManagement?.showSetupOnFirstLoad!==false){
    await editor('owner/setup',{email,password,firstName:'Demo',lastName:'Local'});
  }
  delete headers.cookie;
  await editor('login',{emailOrLdapLoginId:email,password});
  assert(headers.cookie);
  const repair=process.argv[2]==='--wf03-review';
  for(const i of repair?[3,4,5,6]:[10,9,8,7,6,5,4,3,2,1]){
    const id=(i===3||i>=6?'LabGemini':'Demo')+'WF'+String(i).padStart(2,'0');
    const path='workflows/'+id;
    let w=await editor(path);
    assert(w.versionId&&!w.nodes.some(n=>n.type.endsWith('.scheduleTrigger')));
    if(repair){
      const graph=require('./live-graph.cjs');
      graph.audit(w);
      const review=i===3&&graph.separateReview(w);
      const alertEmail=i===5&&graph.addAlertEmail(w);
      if(graph.scopeChannels(w)||review||alertEmail){
        assert.equal(w.activeVersionId,w.versionId,'Unpublished workflow edits detected');
        graph.audit(w);
        const {nodes,connections,versionId,name}=w;
        await editor(path,{nodes,connections,versionId,name},'PATCH');
        w=await editor(path);
      } else assert.equal(w.activeVersionId,w.versionId,'Check unpublished workflow edits');
      if(i===3)assert(w.nodes.some(n=>n.id==='manual-review'));
      if(i===5)assert(w.nodes.some(n=>n.id==='send-gmail-alert'));
      assert(!graph.scopeChannels(structuredClone(w)),'Workflow scope was not saved');
      graph.audit(w);
    }
    if(w.activeVersionId!==w.versionId){
      await editor(path+'/activate',{versionId:w.versionId});
      w=await editor(path);
    }
    assert(w.activeVersionId && w.activeVersionId===w.versionId);
    if(process.env.V2_LIVE==='true'){
      console.log(id,require('./live-graph.cjs').audit(w),'connected processing nodes');
      if(i===1||i>=6&&i<(process.env.V2_VPS==='true'?9:10))assert(w.nodes.some(n=>n.type.endsWith('.executeWorkflow')&&n.parameters.workflowId.value===(i===1?'DemoWF02':'LabGeminiWF'+String(i+1).padStart(2,'0'))));
    }
    if(i!==2&&!(process.env.V2_LIVE==='true'&&i>6&&!(i===10&&process.env.V2_VPS==='true'))){
      const h=w.nodes.find(n=>n.type.endsWith('.webhook'));
      assert(h.credentials.httpHeaderAuth.id==='LabCredhook'&&h.parameters.authentication==='headerAuth');
      const url=base+'/webhook/'+h.parameters.path;
      for(let a=0;a<25;a++){
        const probe=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000)});
        if([401,403].includes(probe.status))break;
        if(a===24||probe.status!==404)throw Error(id+' registration '+probe.status);
        await new Promise(r=>setTimeout(r,500));
      }
    }
    console.log(id,'published');
  }
}
main().catch(e=>{console.error('Editor check failed:',e.message.slice(0,120));process.exitCode=1});
