const assert=require('node:assert/strict');
const express=require('express');
if(process.env.DATABASE_URL!=='postgresql://postgres:wf01-test-only@127.0.0.1:55439/wf01verify')throw Error('Test DB only');
const app=express();app.use(express.json());
app.use('/performance',require('../dist/routes/performance-data').default);
app.use('/monitoring',require('../dist/routes/monitoring-data').default);
app.use('/collection',require('../dist/routes/collection-runs').default);
let checks=0;
const server=app.listen(0,'127.0.0.1',async()=>{
 const base='http://127.0.0.1:'+server.address().port;
 try{
  for(const endpoint of ['performance','monitoring']){
   const response=await fetch(base+'/'+endpoint);assert.equal(response.status,200);checks++;
   const payload=await response.json();assert(payload.success);checks++;
   for(const row of payload.data){for(const metric of endpoint==='monitoring'?row.metrics:[row]){assert.equal(typeof metric.views,'number');assert.equal(typeof metric.likes,'number');assert.equal(typeof metric.comments,'number');checks+=3;if('viewsMissing' in metric){assert.equal(typeof metric.viewsMissing,'boolean');checks++;}}}
  }
  assert.equal((await fetch(base+'/collection/missing/next')).status,401);checks++;
  process.env.COLLECTION_SERVICE_TOKEN='test-only-token';
  assert.equal((await fetch(base+'/collection/missing/next',{headers:{'x-workflow-token':'test-only-token'}})).status,404);checks++;
  assert.equal((await fetch(base+'/collection',{method:'POST',headers:{'x-workflow-token':'test-only-token','Content-Type':'application/json'},body:JSON.stringify({batchId:'short'})})).status,400);checks++;
  console.log(`PASS ${checks} HTTP contract/auth assertions; WF04/WF05 numeric fields preserved, missing flags additive`);
 }catch(e){console.error(e);process.exitCode=1;}finally{server.close();await require('../dist/prisma/client').prisma.$disconnect();}
});
