const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.PILOT_MODEL='gemini-3.5-flash-lite';
delete process.env.PILOT_API_KEY;
global.fetch=()=>{throw Error('Network forbidden')};
const {queue,attempt,executeOnce}=require('./targeted.cjs');
const {decode}=require('./pilot.cjs');
const {stagePrompt,narrativeSchema,validateNarrative}=require('../../dist/services/ai-v2');
const {demoSnapshot}=require('../../dist/services/insights');
const response=text=>Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]});
const fixture=job=>{
  const {facts,phrases}=JSON.parse(job.prompt.split('\n').at(-1));
  const {factId,findingId}=facts[0];
  return {schemaVersion:1,entries:[{factId,findingId,text:phrases[0]}]};
};
async function main(){
  for(const job of queue){
    const schema=narrativeSchema(job);
    assert.deepEqual(schema.required,['schemaVersion','entries']);
    const arr=schema.properties.entries;
    assert.equal(arr.minItems,1);assert.equal(arr.maxItems,job.facts.length);
    assert.deepEqual(arr.items.required,['factId','findingId','text']);
    assert.deepEqual(arr.items.properties.text.enum,job.phrases);
    assert.match(job.prompt,/ít nhất một fact/);
    const valid=fixture(job);
    assert.deepEqual(validateNarrative(valid,job),valid);
    for(const patch of [{factId:'fake'},{findingId:job.facts[1].findingId},{text:'99% https://invalid.test'},{text:'Ngoài phạm vi nhiệm vụ'}]){
      assert.throws(()=>validateNarrative({...valid,entries:[{...valid.entries[0],...patch}]},job));
    }
    await assert.rejects(decode(response('{"schemaVersion":1,"entries":[]}'),job),/EMPTY_ENTRIES/);
    const empty=stagePrompt(demoSnapshot(14,9999),Number(job.workflow.slice(2)),job.model);
    let calls=0;
    await attempt(empty,()=>calls++,'',r=>assert.equal(r.reason,'NO_ELIGIBLE_FACTS'));
    assert.equal(calls,0);
    const events=[];
    await attempt(job,async()=>{throw new DOMException('test','TimeoutError')},'',r=>events.push(r));
    assert.equal(events.at(-1).reason,'TIMEOUT');
  }
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'targeted-'));
  try{
    const file=path.join(dir,'test.jsonl');
    let calls=0;
    const send=async(url,opts)=>{
      const job=queue[calls++],body=JSON.parse(opts.body);
      assert.equal(body.contents[0].parts[0].text,job.prompt);
      assert.deepEqual(body.generationConfig.responseJsonSchema,narrativeSchema(job));
      if(job.workflow==='WF09')return new Response('secret',{status:503});
      return response(JSON.stringify(fixture(job)));
    };
    await executeOnce(file,send,'secret');
    await assert.rejects(executeOnce(file,send,'secret'),{code:'EEXIST'});
    assert.equal(calls,3);
    const raw=fs.readFileSync(file,'utf8');
    assert(!raw.includes('secret'));
    const rows=raw.trim().split('\n').map(x=>JSON.parse(x));
    assert.deepEqual(rows.filter(r=>r.reason).map(r=>r.reason),['VALIDATED','HTTP_503','VALIDATED']);
    assert.equal(rows[3].http,503);
    for(const status of [200,503]){
      const ledger=path.join(dir,'wf10-'+status);
      let count=0;
      const stub=async(url,opts)=>{
        count++;
        const body=JSON.parse(opts.body);
        assert.equal(body.contents[0].parts[0].text,queue[2].prompt);
        assert.deepEqual(body.generationConfig.responseJsonSchema,narrativeSchema(queue[2]));
        return status===503?new Response('secret',{status}):response(JSON.stringify(fixture(queue[2])));
      };
      await executeOnce(ledger,stub,'secret',true);
      await assert.rejects(executeOnce(ledger,stub,'secret',true),{code:'EEXIST'});
      assert.equal(count,1);
      const log=fs.readFileSync(ledger,'utf8');
      assert(!log.includes('secret'));
      const records=log.trim().split('\n').map(line=>JSON.parse(line));
      assert.deepEqual(records.map(r=>r.workflow),['WF10','WF10']);
      assert.deepEqual(records.map(r=>r.state),['RESERVED',status===200?'READY':'FALLBACK']);
      assert.equal(records[1].http,status);
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
  console.log('PASS targeted offline');
}
main().catch(e=>{console.error(e);process.exitCode=1});
