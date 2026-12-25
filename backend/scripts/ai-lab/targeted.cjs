const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { jobs, decode, PilotError } = require('./pilot.cjs');
const { narrativeSchema } = require('../../dist/services/ai-v2');
const root = path.resolve(__dirname, '../../..');
const model = 'gemini-3.5-flash-lite';
const parent = 'fa8563c60776fe29a50fc3ef91959f5acfd98cbb3a7eb86b3e4f959bf57b1e3c';
const target = path.join(root, '.pilot-targeted.jsonl');
const queue = [jobs[1],jobs[4],jobs[5]];
function check(){
  const raw = fs.readFileSync(path.join(root,'.pilot-six.jsonl'));
  if(createHash('sha256').update(raw).digest('hex')!==parent)throw Error('PARENT');
  const rows=raw.toString().trim().split('\n').map(line=>JSON.parse(line));
  if(queue.map(j=>j.workflow).join()!=='WF06,WF09,WF10')throw Error('SCOPE');
  for(const j of queue){
    const old=rows.find(r=>r.workflow===j.workflow && r.state==='RESERVED');
    if(old?.model!==model || j.model!==model || old.evidenceKey!==j.evidenceKey ||
       rows.some(r=>r.workflow===j.workflow && r.state==='READY') || /https?:\/\//i.test(j.prompt))throw Error('REVISION');
  }
}
async function attempt(job,send,key,record){
  if(!job.facts.length)return record({state:'SKIPPED',reason:'NO_ELIGIBLE_FACTS',entries:[]});
  const generationConfig={responseMimeType:'application/json',maxOutputTokens:2048,
    responseJsonSchema:narrativeSchema(job)};
  record({state:'RESERVED'});
  let http=null, result;
  try{
    const response=await send('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{'content-type':'application/json','x-goog-api-key':key},
      body:JSON.stringify({contents:[{role:'user',parts:[{text:job.prompt}]}],generationConfig})
    });
    http=response.status;
    result=await decode(response,job);
  }catch(e){
    const reason=e instanceof PilotError && /^[A-Z_0-9]+$/.test(e.message)
      ? e.message : ['TimeoutError','AbortError'].includes(e.name)?'TIMEOUT':'NETWORK';
    return record({state:'FALLBACK',http,reason});
  }
  record({state:'READY',http,reason:'VALIDATED',findingIds:result.entries.map(e=>e.findingId)});
}
const targetedHash='72227d6d869761c76a38394374e9fbf1804eff0c54f14556ca4a36d5ab17a45b';
function checkWF10(){
  check();
  const raw=fs.readFileSync(target);
  if(createHash('sha256').update(raw).digest('hex')!==targetedHash)throw Error('PARENT');
  const last=JSON.parse(raw.toString().trim().split('\n').at(-1));
  const job=queue[2];
  if(last.parent!==parent || last.workflow!=='WF10' || last.state!=='FALLBACK' || last.http!==503 ||
     last.promptVersion!==job.promptVersion || last.model!==job.model || last.evidenceKey!==job.evidenceKey ||
     !job.facts.length || !narrativeSchema(job))throw Error('REVISION');
  return job;
}
async function executeOnce(file,send,key,onlyWF10=false){
  const selected=onlyWF10?[checkWF10()]:queue;
  if(!onlyWF10)check();
  const fd=fs.openSync(file,'wx',0o600);
  try{
    for(const [i,job] of selected.entries()){
      const {workflow,promptVersion,evidenceKey}=job;
      await attempt(job,send,key,event=>{
        const row={parent:onlyWF10?targetedHash:parent,workflow,promptVersion,evidenceKey,model,slot:i+1,at:new Date().toISOString(),...event};
        fs.writeFileSync(fd,JSON.stringify(row)+'\n');
        fs.fsyncSync(fd);
        console.log(workflow,event.state,event.http??'-',event.reason??'-');
      });
    }
  }finally{fs.closeSync(fd)}
}
async function main(){
  const job=checkWF10();
  const file=path.join(root,'.pilot-wf10.jsonl');
  if(fs.existsSync(file))throw Error('EXISTS');
  console.log('Synthetic only',job.workflow,job.promptVersion,model,job.evidenceKey,'max requests 1, retries 0');
  if(process.argv.length!==3 || process.argv[2]!=='--approved-wf10')return;
  const key=process.env.PILOT_API_KEY;
  if(!key||key.length<20||/\s/.test(key)||process.env.PILOT_QUOTA_CHECKED!=='yes')throw Error('CONFIG');
  await executeOnce(file,fetch,key,true);
  if(JSON.parse(fs.readFileSync(file,'utf8').trim().split('\n').at(-1)).state!=='READY')process.exitCode=1;
}
if(require.main===module)main().catch(e=>{
  console.error('Targeted pilot blocked:', ['PARENT','REVISION','SCOPE','EXISTS','CONFIG'].includes(e.message)?e.message:'LEDGER_IO');
  process.exitCode=1;
});
module.exports={attempt,executeOnce,queue};
