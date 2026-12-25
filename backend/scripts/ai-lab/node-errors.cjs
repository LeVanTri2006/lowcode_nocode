// CLI success includes continueRegularOutput failures. Never copy raw error bodies or tokens.
const fs=require('node:fs');
const [dir,run,events]=process.argv.slice(2);
const read=file=>fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';
const errors=[];
for(const wf of ['WF03','WF06']){
  const log=read(dir+'/'+run+'-'+wf+'.log');
  if(!log)continue;
  let data;
  try{
    // Ignore runner startup/shutdown messages around the CLI JSON.
    const json=log.slice(log.indexOf('\n{')+1,log.lastIndexOf('\n}')+2);
    data=JSON.parse(json).data.resultData.runData;
  }catch{
    errors.push({wf,error:'CLI_JSON_UNAVAILABLE'});
    continue;
  }
  for(const [node,runs] of Object.entries(data||{})){
    if(!/^(Prepare WF\d\d Gemini|WF\d\d Gemini|Validate and Save WF\d\d)$/.test(node))continue;
    for(const step of runs){
      const items=step.data?.main?.flat()||[];
      const problem=step.error||items.find(i=>i?.json?.error)?.json.error;
      if(problem)errors.push({node,error:(problem.message||problem)==='invalid syntax'?'invalid syntax':'NODE_ERROR'});
    }
  }
}
const records=read(events).trim().split('\n').filter(Boolean);
const reserved=records.map(line=>JSON.parse(line)).filter(row=>row.state==='RESERVED');
const requests=reserved.filter(row=>row.source!=='fixture').length;
const report={run,gatewayLog:fs.existsSync(events)?(records.length?'present':'empty'):'missing',
  cumulativeRequests:requests,fixtureCalls:reserved.length-requests,errors};
fs.writeFileSync(dir+'/'+run+'.node-errors.json',JSON.stringify(report,null,2)+'\n',{mode:0o600});
if(!requests||errors.length)console.error(JSON.stringify(report));
if(!requests)process.exitCode=1;
