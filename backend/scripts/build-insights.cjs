const fs=require('node:fs'),path=require('node:path');
const dir=path.resolve(__dirname,'../../workflows');
const file=path.join(dir,'WF06 V2 - Content Trends.json');
const base=JSON.parse(fs.readFileSync(file));
const http=base.nodes.find(n=>n.id==='backend-analysis');
http.parameters.url="={{$json.backendBase + '/api/analytics-v2/internal/trends?days=7'}}";
http.retryOnFail=false;
delete http.maxTries;delete http.waitBetweenTries;
fs.writeFileSync(file,JSON.stringify(base,null,2)+'\n');
for(let stage=6;stage<=10;stage++){
 const wf=structuredClone(base);
 wf.name='WF'+String(stage).padStart(2,'0')+' V2 - '+['Start Snapshot','Opportunities','Risks','Plan','Report'][stage-6];
 const request=wf.nodes.find(n=>n.id==='backend-analysis');
 request.name=['Freeze Evidence','Read Opportunities','Read Risks','Read Plan','Save Report'][stage-6];
 Object.assign(request.parameters,{method:'POST',url:'http://wf01-backend:3000/api/analytics-v2/internal/steps/'+stage,
   sendBody:true,specifyBody:'json',jsonBody:stage===6?'{}':'={{ {key:$json.key,stage:$json.stage} }}'});
 const trigger=wf.nodes.find(n=>n.id===(stage===6?'manual':'input'));
 wf.nodes=[trigger,request];
 wf.connections={};
 function link(a,b){wf.connections[a.name]={main:[[{node:b.name,type:'main',index:0}]]}}
 link(trigger,request);
 if(stage<10){
  const child={name:'Run WF'+(stage+1)+' V2',id:'child',position:[760,0],type:'n8n-nodes-base.executeWorkflow',typeVersion:1.2,
   parameters:{workflowId:{__rl:true,mode:'id',value:'REMAP_WF'+(stage+1)},options:{waitForSubWorkflow:true}}};
  wf.nodes.push(child);link(request,child);
 }
 fs.writeFileSync(path.join(dir,wf.name+'.json'),JSON.stringify(wf,null,2)+'\n');
}
