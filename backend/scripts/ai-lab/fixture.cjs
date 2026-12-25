const fs=require('node:fs'),http=require('node:http');
const stages=[10,9,8,7,6,3];
const code=n=>'WF'+String(n).padStart(2,'0');
if(process.argv[2]==='prepare'){
 const out=process.argv[3];
 const credentials=[['backend','httpHeaderAuth',{name:'x-workflow-token',value:process.env.LAB_TOKEN}],
 ['hook','httpHeaderAuth',{name:'x-workflow-token',value:process.env.LAB_HOOK}]];
 const workflows=stages.map(n=>{
   const w=structuredClone(require('../build-ai-v2-workflows.cjs').build(n));
   const original=JSON.parse(fs.readFileSync('workflows/'+w.name+'.json'));
   require('node:assert/strict').deepEqual(w,original);
   w.id='LabGemini'+code(n);
   credentials.push([code(n),'googlePalmApi',{host:process.env.FAULT==='timeout'?'http://deadline:8080':'http://fixture:8080',apiKey:'fixture-'+code(n)}]);
   for(const node of w.nodes){
     if(node.id==='child')node.parameters.workflowId.value='LabGemini'+code(n+1);
     if(node.credentials){
       const type=Object.keys(node.credentials)[0];
       const name=type==='googlePalmApi'?code(n):node.id==='webhook'?'hook':'backend';
       node.credentials[type]={id:'LabCred'+name,name};
     }
   }
   return w;
 });
 fs.writeFileSync(out+'/flows.json',JSON.stringify(workflows));
 fs.writeFileSync(out+'/creds.json',JSON.stringify(credentials.map(([name,type,data])=>({id:'LabCred'+name,name,type,data}))));
} else {
 const calls=[];
 http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.url==='/calls')return res.end(JSON.stringify(calls));
  try{
   let body='';for await(const chunk of req)body+=chunk;
   const prompt=JSON.parse(body).contents[0].parts[0].text;
   const data=JSON.parse(prompt.split('\n').at(-1));
   const wf=data.workflow||'WF03';
   if(!req.url.includes('generateContent')||!req.url.includes(wf))throw Error('wrong model or path');
   const output=wf==='WF03'?{topic:data.title,category:'Công nghệ',content_type:'Đánh giá',sentiment:'Trung tính',keywords:['camera'],summary:'Đánh giá camera',target_audience:'Người xem',key_message:'Thử camera'}:
   {schemaVersion:1,entries:[{factId:data.facts[0].factId,findingId:data.facts[0].findingId,text:data.phrases[0]}]};
   calls.push({wf,output});console.log(JSON.stringify({wf,output}));
   const fault=process.env.FAULT;
   if(wf===process.env.FAIL_WF && fault){
    if(fault==='timeout')return;
    if(fault!=='invalid'){res.statusCode=Number(fault);return res.end(JSON.stringify({error:{message:'lab',code:Number(fault)}}))}
   }
   const text=wf===process.env.FAIL_WF && fault==='invalid'?'bad JSON':JSON.stringify(output);
   res.end(JSON.stringify({candidates:[{content:{parts:[{text}],role:'model'},finishReason:'STOP',index:0}]}));
  }catch(e){console.error(e.message);res.writeHead(400);res.end('{}')}
 }).listen(8080);
}
