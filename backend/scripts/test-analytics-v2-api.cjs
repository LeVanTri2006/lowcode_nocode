const assert = require('node:assert/strict');
const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { createAnalyticsV2Router } = require('../dist/routes/analytics-v2');
const { demoVideos } = require('../dist/services/analytics-v2-demo');
const { monitorVideo } = require('../dist/services/analytics-v2');
if (process.env.DATABASE_URL !== 'postgresql://postgres:wf0405-test-only@127.0.0.1:55443/postgres') throw Error('Dedicated test database required');
const db = new PrismaClient();
let count = 0;
const eq = (a,b) => { assert.deepEqual(a,b); count++; };
const app = express();app.use(express.json());app.use('/api/analytics-v2',createAnalyticsV2Router(db));app.use((error,req,res,next)=>res.status(500).json({success:false,message:'Test error'}));
app.use('/legacy/performance',require('../dist/routes/performance-data').default);
app.use('/legacy/monitoring',require('../dist/routes/monitoring-data').default);
(async()=>{
 const fixture=demoVideos();
 // This exact localhost database is disposable; replace only its synthetic fixture IDs.
 // The historical sentinel (competitor/content 99) is intentionally preserved.
 await db.competitor.deleteMany({where:{id:{in:[1,2]}}});
 for(const id of [1,2]) await db.competitor.upsert({where:{id},update:{},create:{id,name:'Fixture '+id,platform:'youtube',channelId:'test-'+id,url:'https://example.test'}});
 for(const v of fixture) {
  const {socialMetrics,competitor,...video}=v;
  await db.socialContent.create({data:{...video,contentId:'demo'+String(v.id).padStart(7,'0'),description:'Synthetic only',socialMetrics:{create:socialMetrics}}});
 }
 await db.$executeRawUnsafe("SELECT setval(pg_get_serial_sequence('social_metrics','id'), (SELECT max(id) FROM social_metrics), true)");
 const history=await db.socialMetric.findFirst({where:{socialContentId:99}});eq([history.views,history.viewsMissing,history.likes,history.likesMissing],[0,false,0,false]);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const origin='http://127.0.0.1:'+server.address().port;
 const request=async(path,options={})=>{const r=await fetch(origin+'/api/analytics-v2'+path,options);return {status:r.status,body:await r.json()}};
 try{
  for(const endpoint of ['performance','monitoring']){
   const response=await fetch(origin+'/legacy/'+endpoint);eq(response.status,200);
   const payload=await response.json();
   assert(payload.success&&payload.data.every(row=>(endpoint==='monitoring'?row.metrics:[row]).every(m=>['views','likes','comments'].every(k=>typeof m[k]==='number'&&typeof m[k+'Missing']==='boolean'))));count++;
  }
  delete process.env.ANALYTICS_V2_DEMO;delete process.env.YOUTUBE_DERIVED_METRICS_APPROVED;
  let r=await request('/performance');eq(r.status,200);eq(r.body.data.derivedMetricsAllowed,false);assert(r.body.data.rows.every(v=>v.derived.multiplier===null&&v.derived.engagementPercent===null));count++;
  process.env.COLLECTION_SERVICE_TOKEN='mock-service-only';const post={method:'POST',headers:{'Content-Type':'application/json','x-workflow-token':'mock-service-only'},body:'{}'};
  eq((await request('/monitoring/run',post)).status,403);eq(await db.analyticsAlertV2.count(),0);
  process.env.YOUTUBE_DERIVED_METRICS_APPROVED='true';
  delete process.env.YOUTUBE_RETENTION_APPROVED;
  eq((await request('/monitoring/run',post)).status,403);
  process.env.YOUTUBE_RETENTION_APPROVED='true';
  r=await request('/performance');eq(r.body.data.rows[0].derived.multiplier,3);eq(r.body.data.rows[0].derived.sampleSize,5);
  r=await request('/monitoring');eq(r.body.data.rows.find(v=>v.id===2).signals.comments.delta,null);
  eq((await request('/monitoring?minPercent=-1')).status,400);eq((await request('/monitoring?minAbsolute=Infinity')).status,400);
  eq((await request('/monitoring/run',{...post,headers:{'Content-Type':'application/json'}})).status,401);
  eq((await request('/monitoring/run',{...post,body:'{"thresholds":{"minPercent":-1}}'})).status,400);
  const results=await Promise.all([request('/monitoring/run',post),request('/monitoring/run',post)]);
  assert(results.every(r=>r.status===200));count++;
  const expected=fixture.flatMap(v=>monitorVideo(v).alerts).length;
  eq(await db.analyticsAlertV2.count(),expected);eq(results.reduce((n,r)=>n+r.body.data.created,0),expected);
  r=await request('/monitoring/run',post);eq(r.body.data.created,0);eq(r.body.data.deduplicated,expected);
  const stored=(await request('/alerts')).body.data.rows;
  eq(stored.length,expected);
  const acceleration=stored.find(a=>a.signal==='views_acceleration');
  eq([acceleration.evidence.before,acceleration.evidence.after,acceleration.evidence.hours],[20000,30000,1]);
  r=await request('/monitoring?minAbsolute=999999');assert(r.body.data.rows.every(v=>v.alerts.length===0));count++;
  // A separately observed pair creates a new event without duplicating earlier pairs.
  await db.socialMetric.create({data:{socialContentId:1,capturedAt:new Date('2026-12-03T01:00:00Z'),views:50000,likes:100,comments:12}});
  r=await request('/monitoring/run',post);assert(r.body.data.created>0);count++;
  process.env.ANALYTICS_V2_DEMO='true';const before=await db.analyticsAlertV2.count();r=await request('/monitoring/run',post);eq(r.body.data.source,'synthetic');eq(r.body.data.created,0);eq(await db.analyticsAlertV2.count(),before);
  console.log(`PASS ${count} API/PostgreSQL assertions: gate, null, thresholds, concurrent replay, new pair, demo no writes`);
 }finally{server.close();await db.$disconnect();await require('../dist/prisma/client').prisma.$disconnect()}
})().catch(e=>{console.error(e);process.exitCode=1});
