const fs=require('node:fs'),assert=require('node:assert/strict');
process.env.PILOT_MODEL='gemini-3.5-flash-lite';
const {jobs}=require('./pilot.cjs');
const {taskKey,validateNarrative,validateLabels}=require('../../dist/services/ai-v2');
const [dir,mode]=process.argv.slice(2);
const lines=file=>fs.readFileSync(dir+'/'+file,'utf8').trim().split('\n').filter(Boolean);
const events=lines(mode.endsWith('stub')?'dry.jsonl':'live.jsonl').map(l=>JSON.parse(l));
const tasks=lines('first.tasks').map(l=>JSON.parse(l));
const executions=lines('first.ids').map(l=>l.split('|'));
const replay=lines('replay.ids').map(l=>l.split('|')).filter(([id])=>!executions.some(r=>r[0]===id));
const targeted=mode.startsWith('wf09-');
const live=mode.endsWith('live');
const results=[];
for(const j of jobs){
  const wf=j.workflow;
  const calls=events.filter(e=>e.workflow===wf);
  const row=calls[1];
  const task=tasks.find(t=>t.key===taskKey(j));
  const exec=executions.find(([id,name])=>id===row?.executionId&&name==='LabGemini'+wf);
  const repeat=replay.find(r=>r[1]==='LabGemini'+wf);
  const source=targeted&&wf!=='WF09'?'fixture':live?'provider':'stub';
  let valid=false;
  try{
    assert(calls.every(c=>c.source===source&&c.taskKey===taskKey(j)&&c.executionId===row.executionId));
    if(targeted&&wf==='WF09')assert(row.structured&&row.promptVersion==='wf9-narrative-v2.2');
    assert.equal(calls.length,2);assert.equal(calls[0].state,'RESERVED');
    assert.equal(exec[2],'success');assert.equal(repeat[2],'success');
    assert.equal(row.http,200);assert.equal(row.state,'VALIDATED');
    assert.equal(task.state,'READY');
    if(wf==='WF03'){validateLabels(task.result);assert(task.linked)}
    else{
      const {entries}=validateNarrative(task.result,j);
      assert(entries.length);
      assert.deepEqual(entries.map(({factId,findingId})=>({factId,findingId})),row.references);
    }
    valid=true;
  }catch{}
  results.push({workflow:wf,executionId:exec?.[0],replayId:repeat?.[0],model:j.model,promptVersion:j.promptVersion,
    source,requests:calls.filter(c=>c.state==='RESERVED'&&c.source!=='fixture').length,http:row?.http,reason:row?.reason,
    references:row?.references,backend:task?.state,valid});
}
fs.writeFileSync(dir+'/summary.json',JSON.stringify({mode,results},null,2));
console.table(results.map(({references,...r})=>r));
const table=['# '+mode+' · n8n synthetic', '',
  '| Workflow | ID / replay | Requests | HTTP | Validator | DB | Evidence | Canvas | UI |',
  '|---|---|---|---|---|---|---|---|---|'];
for(const r of results){
  const w=r.workflow;
  table.push(['',w+' ('+r.source+')',(r.executionId??'—')+' / '+(r.replayId??'—'),r.requests,r.http??'—',r.reason??'—',
    r.backend??'—',r.references?.map(x=>x.findingId).join(', ')||'—','[Canvas]('+w+'-canvas.png)',
    '[Desktop]('+w+'-1440.png) · [Mobile]('+w+'-390.png)',''].join('|'));
}
fs.writeFileSync(dir+'/evidence.md',table.join('\n')+'\n');
assert.equal(tasks.length,6);
assert.equal(events.length,12);
if(targeted){
  assert.equal(results.reduce((n,r)=>n+r.requests,0),1);
  if(live)assert.deepEqual(events.filter(r=>r.source==='provider'),lines('../.pilot-live-n8n-wf09.jsonl').map(line=>JSON.parse(line)));
}
assert(results.every(r=>r.valid));
