const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.PILOT_MODEL='gemini-3.5-flash-lite';
delete process.env.PILOT_API_KEY;
global.fetch=()=>{throw Error('Network forbidden')};
const {jobs,decode,remaining,execute}=require('./pilot.cjs');
const reserved=({workflow,promptVersion,evidenceKey,model})=>({workflow,promptVersion,evidenceKey,model,state:'RESERVED'});
const baseline=[reserved(jobs[0]),{workflow:'WF03',state:'READY'},reserved(jobs[1])]
  .map(x=>JSON.stringify(x)).join('\n')+'\n';
const reply=(text,finishReason='STOP')=>Response.json({candidates:[{finishReason,content:{parts:[{text}]}}]});
const entry=job=>({factId:job.facts[0].factId,findingId:job.facts[0].findingId,text:job.phrases[0]});
const narrative=(...entries)=>reply(JSON.stringify({schemaVersion:1,entries}));
async function main(){
  const job=jobs[1],e=entry(job);
  const labels={topic:'Camera',category:'Máy ảnh',content_type:'Đánh giá',sentiment:'Trung tính',
    keywords:['ảnh'],summary:'Thử camera',target_audience:'Người xem',key_message:'Thử ảnh'};
  assert.deepEqual(await decode(reply(JSON.stringify(labels)),jobs[0]),labels);
  assert.deepEqual((await decode(narrative(e),job)).entries,[e]);
  const cases=[
    [new Response('',{status:429}),'HTTP_429'],[new Response('',{status:503}),'HTTP_503'],
    [new Response('bad'),'HTTP_BODY_JSON'],[Response.json({}),'NO_CANDIDATE'],
    [Response.json({promptFeedback:{blockReason:'SAFETY'}}),'PROMPT_BLOCKED'],
    [reply('','MAX_TOKENS'),'FINISH_MAX_TOKENS'],[reply('','SAFETY'),'FINISH_SAFETY'],
    [Response.json({candidates:[{finishReason:'STOP',content:{parts:[{},{}]}}]}),'SCHEMA_CONTENT_PARTS'],
    [reply('broken'),'MODEL_JSON'],[reply('{}'),'SCHEMA'],[narrative(),'EMPTY_ENTRIES'],
    [narrative({...e,factId:'other'}),'UNKNOWN_FACT_ID_0'],
    [narrative({...e,findingId:job.facts[1].findingId}),'FINDING_ID_MISMATCH_0'],
    [narrative({...e,text:'secret'}),'PHRASE_NOT_ALLOWED_0'],
    [narrative(e,e),'DUPLICATE_FACT_ID_1'],[narrative({...e,extra:1}),'SCHEMA_ENTRY_0']
  ];
  for(const [response,code] of cases)await assert.rejects(decode(response,job),{message:code});
  assert.throws(()=>remaining(baseline.trim()),/TRUNCATED/);
  assert.throws(()=>remaining(baseline.replace(job.model,'other')),/REVISION/);
  assert.throws(()=>remaining(baseline+baseline),/DUPLICATE/);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pilot-test-'));
  try{
    const file=path.join(dir,'ledger');
    fs.writeFileSync(file,baseline);
    const calls=[];
    const send=async(_,opts)=>{
      const prompt=JSON.parse(opts.body).contents[0].parts[0].text;
      const j=jobs.find(j=>j.prompt===prompt);
      calls.push(j.workflow);
      return narrative(entry(j));
    };
    await Promise.all([execute(file,true,send,'fake'),assert.rejects(execute(file,true,send,'fake'),{code:'EEXIST'})]);
    await execute(file,true,send,'fake');
    assert.deepEqual(calls,['WF07','WF08','WF09','WF10']);
    assert(fs.readFileSync(file,'utf8').startsWith(baseline));
    const failed=path.join(dir,'failed');
    fs.writeFileSync(failed,baseline);
    await assert.rejects(execute(failed,true,async()=>reply('secret'),'secret'),{message:'WF07 MODEL_JSON'});
    assert.deepEqual(remaining(fs.readFileSync(failed,'utf8')).map(j=>j.workflow),['WF08','WF09','WF10']);
    console.log('PASS offline: valid labels and narrative,',cases.length,'failure cases, resume, replay, lock and partial failure');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1});
