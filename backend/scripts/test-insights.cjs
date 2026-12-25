const assert=require('node:assert/strict'),express=require('express');
const {topicDemo,demoEnd}=require('../dist/services/trends-demo');
const {trendReport}=require('../dist/services/trends-v2');
const {snapshot,advance,mockNarrator}=require('../dist/services/insights');
const {createAnalyticsV2Router}=require('../dist/routes/analytics-v2');
const {PrismaClient}=require('@prisma/client');
if(process.env.WF10_LAB!=='yes'||!/^wf10test[0-9]*$/.test(new URL(process.env.DATABASE_URL).searchParams.get('schema')))throw Error('Isolated lab only');
const db=new PrismaClient(),app=express();
let count=0,calls=0;
const eq=(v,w)=>{assert.deepEqual(v,w);count++};
const {videos,confirmed}=topicDemo();
const build=()=>trendReport(videos,7,demoEnd,undefined,confirmed,true,true);
const report=build(),initial=snapshot(report,true);
eq(initial.facts.map(f=>[f.topic,f.growth]),[['Camera điện thoại',80],['Pin và sạc',-40],['Laptop',null]]);
eq(initial.risks.length,2);eq(initial.tasks.length,3);
eq(initial.rows.find(r=>r.topic==='Tai nghe').reason,'ZERO_BASELINE');
eq(snapshot({...report,rows:[]}).tasks.length,0);
eq(snapshot({...report,rows:[...report.rows,report.rows[0]]},true).key,initial.key);
for(const change of [{source:'youtube'},{derivedMetricsAllowed:false},{schemaVersion:2},{findingId:'fake'}]){
 assert.throws(()=>snapshot({...report,rows:[{...report.rows[0],...change}]}));count++;
}
process.env.COLLECTION_SERVICE_TOKEN=require('crypto').randomUUID();
delete process.env.ANALYTICS_V2_DEMO;
app.use(express.json(),createAnalyticsV2Router(db,async ids=>{calls++;return mockNarrator(ids)}));
const server=app.listen(0,'127.0.0.1');
async function main(){
 await new Promise(resolve=>server.once('listening',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const post=(n,body={},auth=true)=>fetch(base+'/internal/steps/'+n,{method:'POST',headers:{'content-type':'application/json','x-workflow-token':auth?process.env.COLLECTION_SERVICE_TOKEN:''},body:JSON.stringify(body)});
 eq((await post(6,{},false)).status,401);eq((await post(6)).status,403);
 eq((await fetch(base+'/insights')).status,403);
 eq(await db.insightSnapshot.count(),0);
 process.env.ANALYTICS_V2_DEMO='true';
 for(const path of ['performance','trends']){
  eq((await fetch(base+'/internal/'+path)).status,401);
  eq((await fetch(base+'/'+path)).status,200)
 }
 eq((await post(9)).status,409);
 let body={};
 for(let n=6;n<10;n++){body=await(await post(n,body)).json();eq(body.stage,n)}
 const results=await Promise.all([post(10,body),post(10,body),post(10,body)]);
 eq(results.map(r=>r.status),[200,200,200]);eq(calls,1);
 eq((await(await post(10,body)).json()).state,'READY');eq(calls,1);eq(await db.insightSnapshot.count(),1);
 const data=(await(await fetch(base+'/insights')).json()).data;
 eq(data.facts[0].findingId,report.rows[0].findingId);
 eq(data.facts[0].videos[3].pair[0].metricId,1030);
 eq(data.facts[0].videos[3].pair[0].capturedAt,'2026-12-20T00:00:00.000Z');
 for(const [status,stub] of [
  ['INVALID',async()=>({schemaVersion:1,factId:'fake',focus:'review'})],
  ['INVALID',async ids=>({schemaVersion:2,factId:ids[0],focus:'review'})],
  ['INVALID',async ids=>({...await mockNarrator(ids),url:'https://example.test',views:999})],
  ['429',async()=>{throw Error('429')}],['503',async()=>{throw Error('503')}],['TIMEOUT',()=>new Promise(()=>{})]
 ]){
  videos[0].socialMetrics[1].views++;
  const revised=snapshot(build(),true);
  eq(revised.key!==initial.key,true);
  for(let n=6;n<10;n++)await advance(db,revised,n);
  let attempts=0;
  const invoke=()=>advance(db,revised,10,ids=>{attempts++;return stub(ids)},20);
  const row=await invoke();eq(row.state,status);eq(row.payload.tasks.length,3);eq(row.narrative,null);
  await invoke();eq(attempts,1);
 }
 eq(await db.insightSnapshot.count(),7);eq(await db.report.count(),0);
 console.log('PASS',count,'assertions')
}
main().finally(async()=>{server.close();await db.$disconnect()});
