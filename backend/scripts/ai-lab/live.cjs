// Host only. No generic forwarding: compare the complete generation body to a local fixture.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const model='gemini-3.5-flash-lite';
process.env.PILOT_MODEL=model;
const {jobs,decode,PilotError}=require('./pilot.cjs');
const {narrativeSchema,taskKey}=require('../../dist/services/ai-v2');
const root=path.resolve(__dirname,'../../..');
const ledger=path.join(root,'.pilot-live-n8n.jsonl');
const endpoint='https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent';
function body(j){
  const generationConfig={responseMimeType:'application/json',maxOutputTokens:2048};
  if(['WF06','WF09','WF10'].includes(j.workflow)){
    generationConfig.responseJsonSchema=narrativeSchema(j);
    assert.equal(generationConfig.responseJsonSchema.properties.entries.minItems,1);
  }
  return {contents:[{role:'user',parts:[{text:j.prompt}]}],generationConfig};
}
function prepare(dir){
  const flows=JSON.parse(fs.readFileSync(dir+'/flows.json'));
  assert.equal(flows.length,6);
  for(const j of jobs){
    const w=flows.find(f=>f.id==='LabGemini'+j.workflow);
    const n=w.nodes.find(n=>n.type.endsWith('.googleGemini'));
    const template=structuredClone(w.nodes.find(n=>n.id==='prepare'));
    const data=body(j);
    // Only the schema and model are fixed in the lab copy. The prompt comes from prepare.
    template.parameters.url='http://fixture:8080/'+j.workflow;
    // n8n ends the expression at the first }}. Separate nested closing braces,
    // including those in the WF06/WF09/WF10 structured response schema.
    template.parameters.jsonBody='={{ {executionId:String($execution.id),taskKey:$json.taskKey,model:$json.model,body:{contents:[{role:"user",parts:[{text:$json.prompt}]}],generationConfig:'+JSON.stringify(data.generationConfig,null,2)+' } } }}';
    template.parameters.options.timeout=45000;
    Object.assign(n,template,{id:n.id,name:n.name,position:n.position,retryOnFail:false,onError:'continueRegularOutput'});
    assert(w.connections[n.name]);
    assert.equal(w.nodes.filter(x=>x.parameters.url===template.parameters.url).length,1);
  }
  fs.writeFileSync(dir+'/flows.json',JSON.stringify(flows));
  const creds=JSON.parse(fs.readFileSync(dir+'/creds.json')).filter(c=>c.type==='httpHeaderAuth');
  fs.writeFileSync(dir+'/creds.json',JSON.stringify(creds));
}
const targetLedger=path.join(root,'.pilot-live-n8n-wf09.jsonl');
function checkParent(){
  const rows=fs.readFileSync(ledger,'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(rows.length,12);
  for(const j of jobs){
    const [first,last]=rows.filter(r=>r.workflow===j.workflow);
    assert.equal(first.state,'RESERVED');
    assert.equal(last.model,model);
    assert.equal(last.evidenceKey,j.evidenceKey);
    if(j.workflow==='WF09'){
      assert.equal(last.promptVersion,'wf9-narrative-v2.1');
      assert.equal(last.reason,'EMPTY_ENTRIES');
      assert.equal(last.state,'FALLBACK');
      assert.equal(j.promptVersion,'wf9-narrative-v2.2');
      assert(j.facts.length);
    }else{
      assert.equal(last.state,'VALIDATED');
      assert.equal(last.taskKey,taskKey(j));
    }
  }
}
function gateway(send,save,targeted=false,live=false){
  const seen=new Set();
  return async (workflow,input)=>{
    const j=jobs.find(j=>j.workflow===workflow);
    if(!j||seen.has(workflow)||seen.size>=6)return {error:{message:'NO_SLOT'}};
    assert.match(input.executionId,/^[1-9][0-9]*$/);
    assert.equal(input.taskKey,taskKey(j));
    assert.equal(input.model,model);
    assert.deepEqual(input.body,body(j));
    seen.add(workflow);
    const fixture=targeted && workflow!=='WF09';
    const source=fixture?'fixture':live?'provider':'stub';
    const base={source,workflow,executionId:input.executionId,model,promptVersion:j.promptVersion,
      evidenceKey:j.evidenceKey,taskKey:input.taskKey,structured:!!input.body.generationConfig.responseJsonSchema};
    save({...base,state:'RESERVED'});
    let status=null,output,event;
    try{
      const response=await (fixture?stub:send)(input.body);
      status=response.status;
      const copy=response.clone();
      const result=await decode(response,j);
      output=(await copy.json()).candidates[0];
      event={state:'VALIDATED',reason:'VALIDATED',references:result.entries?.map(({factId,findingId})=>({factId,findingId}))??[]};
    }catch(e){
      const reason=e instanceof PilotError?e.message:['TimeoutError','AbortError'].includes(e.name)?'TIMEOUT':'NETWORK';
      event={state:'FALLBACK',reason};
      output={error:{statusCode:status,message:reason}};
    }
    save({...base,http:status,...event});
    return output;
  };
}
function stub(data){
  const d=JSON.parse(data.contents[0].parts[0].text.split('\n').at(-1));
  const f=d.facts?.[0];
  const value=f?{schemaVersion:1,entries:[{factId:f.factId,findingId:f.findingId,text:d.phrases[0]}]}:
    {topic:'Camera',category:'Công nghệ',content_type:'Đánh giá',sentiment:'Trung tính',keywords:['ảnh'],summary:'Thử ảnh',target_audience:'Người xem',key_message:'Thử camera'};
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]});
}
function serve(socket,dir,live,targeted){
  if(targeted)checkParent();
  const key=live?fs.readFileSync(0,'utf8').trim():'';
  if(live && (!/[\x21-\x7e]{20,}/.test(key)||/[^\x21-\x7e]/.test(key)||process.env.LIVE_QUOTA!=='confirmed'))throw Error();
  const fd=fs.openSync(live?(targeted?targetLedger:ledger):dir+'/dry.jsonl','wx',0o600);
  const handle=gateway(live?data=>fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{'x-goog-api-key':key,'content-type':'application/json'},body:JSON.stringify(data)}):stub,row=>{
      if(!live||row.source==='provider'){
        fs.writeFileSync(fd,JSON.stringify(row)+'\n');fs.fsyncSync(fd);
      }
      if(live)fs.appendFileSync(dir+'/live.jsonl',JSON.stringify(row)+'\n',{mode:0o600});
    },targeted,live);
  http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    try{
      if(req.method!=='POST'||!process.env.LAB_TOKEN||req.headers['x-workflow-token']!==process.env.LAB_TOKEN)throw Error();
      let raw='';req.setEncoding('utf8');
      for await(const chunk of req){raw+=chunk;if(raw.length>64000)throw Error()}
      res.end(JSON.stringify(await handle(req.url.slice(1),JSON.parse(raw))));
    }catch{res.statusCode=400;res.end('{"error":"LAB_REJECTED"}')}
  }).listen(socket,()=>fs.chmodSync(socket,0o666));
}
async function test(dir){
  const rows=[],post=gateway(stub,row=>rows.push(row));
  const routed=[],sent=[];
  const one=gateway(data=>{sent.push(data);return stub(data)},r=>routed.push(r),true,true);
  const flows=JSON.parse(fs.readFileSync(dir+'/flows.json'));
  for(const j of jobs){
    const n=flows.find(w=>w.id==='LabGemini'+j.workflow).nodes.find(n=>n.name===j.workflow+' Gemini');
    const expr=n.parameters.jsonBody;
    assert.match(expr,/^=\{\{[\s\S]*\}\}$/);
    assert.equal(expr.indexOf('}}'),expr.length-2,j.workflow+' premature expression end');
    const id=String(rows.length+1);
    const input=Function('$json','$execution','return ('+expr.slice(3,-2)+')')({...j,taskKey:taskKey(j)},{id});
    assert.equal(input.executionId,id);
    assert((await one(j.workflow,input)).content);
    assert.equal((await one(j.workflow,input)).error.message,'NO_SLOT');
    await assert.rejects(post(j.workflow,{...input,body:{}}));
    assert((await post(j.workflow,input)).content);
    assert.equal((await post(j.workflow,input)).error.message,'NO_SLOT');
  }
  assert.deepEqual(sent,[body(jobs.find(j=>j.workflow==='WF09'))]);
  assert.deepEqual(routed.filter(r=>r.source==='provider').map(r=>r.workflow),['WF09','WF09']);
  assert.equal(rows.filter(r=>r.state==='VALIDATED').length,6);
  assert.equal(rows.length,12);
  console.log('Offline only: six mappings and validators, invalid payload and replay guards OK');
}
async function main(){
  const [mode,dir,out]=process.argv.slice(2);
  if(mode==='prepare'){prepare(dir);await test(dir)}
  else if(mode==='check-wf09')checkParent();
  else if(mode==='wf09-stub'||mode==='wf09-live')serve(dir,out,mode==='wf09-live',true);
  else if(mode==='stub'||mode==='live')serve(dir,out,mode==='live');
  else throw Error();
}
main().catch(()=>{console.error('Lab preflight or gateway failed. No automatic retry.');process.exitCode=1});
