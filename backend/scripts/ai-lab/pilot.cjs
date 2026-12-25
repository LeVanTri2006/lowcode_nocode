// Standalone provider check. Never reads application DB, n8n credentials or .env.
const fs = require('node:fs');
const path = require('node:path');
const { demoSnapshot } = require('../../dist/services/insights');
const { prepareLabels, stagePrompt, validateLabels, validateNarrative } = require('../../dist/services/ai-v2');
const snapshot = demoSnapshot(7);
const model = process.env.PILOT_MODEL || '';
const validModel = /^gemini-[a-z0-9.-]{1,64}$/.test(model);
const selected = validModel ? model : 'unconfigured';
const jobs = [
  prepareLabels({id:1,platform:'youtube',title:'Thử camera điện thoại trong phòng',description:'Ví dụ mô phỏng so sánh độ rõ của ảnh trong cùng ánh sáng.'},selected),
  ...[6,7,8,9,10].map(n=>stagePrompt(snapshot,n,selected))
];
const file=path.resolve(__dirname,'../../../.pilot-six.jsonl');
class PilotError extends Error {}
function fail(code){throw new PilotError(code)}
function remaining(raw){
  if(!raw.endsWith('\n'))fail('LEDGER_TRUNCATED');
  const seen=new Set(), ready=new Set();
  for(const line of raw.slice(0,-1).split('\n')){
    let row;
    try{row=JSON.parse(line)}catch{fail('LEDGER_JSON')}
    const job=jobs.find(j=>j.workflow===row?.workflow);
    if(!job)fail('LEDGER_WORKFLOW');
    const wf=job.workflow;
    if(row.state==='RESERVED'){
      if(seen.has(wf)||row.model!==model||row.promptVersion!==job.promptVersion||
         row.evidenceKey!==job.evidenceKey)fail('LEDGER_REVISION_OR_DUPLICATE');
      seen.add(wf);
    }else if(row.state==='READY'&&seen.has(wf)&&!ready.has(wf)) ready.add(wf);
    else fail('LEDGER_STATE');
  }
  if(!ready.has('WF03')||!seen.has('WF06')||ready.has('WF06'))fail('LEDGER_BASELINE');
  return jobs.slice(2).filter(j=>!seen.has(j.workflow));
}

// Explain rejections only. The existing validators remain authoritative.
function explain(value,job){
  const shape=(x,keys)=>x && typeof x==='object' && !Array.isArray(x) &&
    Object.keys(x).sort().join(',')===keys;
  if(!job.facts||!shape(value,'entries,schemaVersion')||value.schemaVersion!==1||
     !Array.isArray(value.entries)||value.entries.length>job.facts.length)return 'SCHEMA';
  const seen=new Set();
  for(const [i,e] of value.entries.entries()){
    if(!shape(e,'factId,findingId,text'))return 'SCHEMA_ENTRY_'+i;
    const fact=job.facts.find(f=>f.factId===e.factId);
    if(!fact)return 'UNKNOWN_FACT_ID_'+i;
    if(fact.findingId!==e.findingId)return 'FINDING_ID_MISMATCH_'+i;
    if(seen.has(e.factId))return 'DUPLICATE_FACT_ID_'+i;
    if(typeof e.text!=='string')return 'SCHEMA_TEXT_'+i;
    if(!job.phrases.includes(e.text))return 'PHRASE_NOT_ALLOWED_'+i;
    seen.add(e.factId);
  }
  return 'SCHEMA';
}
async function decode(response,job){
  if(!response.ok)fail('HTTP_'+response.status);
  let payload;
  try{payload=await response.json()}catch(e){
    if(e.name==='TimeoutError'||e.name==='AbortError')fail('TIMEOUT');
    fail(e instanceof SyntaxError?'HTTP_BODY_JSON':'HTTP_BODY_READ');
  }
  const candidate=payload?.candidates?.[0];
  if(!candidate)fail(payload?.promptFeedback?.blockReason?'PROMPT_BLOCKED':'NO_CANDIDATE');
  const reason=candidate.finishReason;
  if(reason!=='STOP'){
    const known=['MAX_TOKENS','SAFETY','RECITATION','OTHER','LANGUAGE','BLOCKLIST','PROHIBITED_CONTENT',
      'SPII','MALFORMED_FUNCTION_CALL','UNEXPECTED_TOOL_CALL','FINISH_REASON_UNSPECIFIED'];
    fail('FINISH_'+(known.includes(reason)?reason:reason?'UNKNOWN':'MISSING'));
  }
  const parts=candidate.content?.parts;
  if(!Array.isArray(parts)||parts.length!==1||typeof parts[0]?.text!=='string')fail('SCHEMA_CONTENT_PARTS');
  if(parts[0].text.length>16000)fail('TEXT_TOO_LONG');
  let value,result;
  try{value=JSON.parse(parts[0].text)}catch{fail('MODEL_JSON')}
  try{result=job.workflow==='WF03'?validateLabels(candidate):validateNarrative(candidate,job)}
  catch(e){fail(e.message==='EMPTY_ENTRIES'?'EMPTY_ENTRIES':explain(value,job))}
  // Allowed by the prompt, but the pilot needs at least one verifiable reference.
  if(result.entries?.length===0)fail('EMPTY_ENTRIES');
  return result;
}
async function execute(target,resume,send,key){
  const lock=target+'.lock';
  const handle=fs.openSync(lock,'wx',0o600);
  try{
    const queue=resume?remaining(fs.readFileSync(target,'utf8')):jobs;
    const fd=fs.openSync(target,resume?fs.constants.O_WRONLY|fs.constants.O_APPEND:'wx',0o600);
    const record=data=>{fs.writeFileSync(fd,JSON.stringify(data)+'\n');fs.fsyncSync(fd)};
    try{
      for(const job of queue){
        const {workflow,promptVersion,evidenceKey}=job;
        let phase='RESERVE';
        try{
          record({workflow,promptVersion,evidenceKey,model,state:'RESERVED'});
          phase='NETWORK';
          const response=await send('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{
            method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
            headers:{'content-type':'application/json','x-goog-api-key':key},
            body:JSON.stringify({contents:[{role:'user',parts:[{text:job.prompt}]}],
              generationConfig:{responseMimeType:'application/json',maxOutputTokens:2048}})
          });
          console.log(workflow,response.status);
          phase='DECODE';
          const result=await decode(response,job);
          phase='SAVE_READY';
          record({workflow,state:'READY',findingIds:result.entries?.map(e=>e.findingId)});
        }catch(e){
          const code=e instanceof PilotError?e.message:['TimeoutError','AbortError'].includes(e.name)?'TIMEOUT':phase;
          fail(workflow+' '+code);
        }
      }
    }finally{fs.closeSync(fd)}
  }finally{fs.closeSync(handle);fs.unlinkSync(lock)}
}
// Historical six-call ledger is sealed. Only the separate targeted CLI can send.
if(require.main===module){
  console.log('Six-request pilot closed. Use targeted.cjs for offline preflight.');
  if(process.argv[2])process.exitCode=1;
}
module.exports={jobs,remaining,decode,execute,PilotError};
