// Use a new disposable PostgreSQL database named wf06fixture on the isolated test network.
const assert=require('node:assert/strict'),express=require('express');
const {PrismaClient}=require('@prisma/client');
const {topicDemo,demoEnd}=require('../dist/services/trends-demo');
const {createAnalyticsV2Router}=require('../dist/routes/analytics-v2');
const url=new URL(process.env.DATABASE_URL);
assert.equal(url.pathname,'/wf06fixture');
assert.equal(process.env.WF06_DISPOSABLE,'yes');
const db=new PrismaClient();
const app=express();app.use(createAnalyticsV2Router(db));
const server=app.listen(0,'127.0.0.1');
let checks=0;
function eq(a,b){assert.deepEqual(a,b);checks++}
async function main(){
 delete process.env.ANALYTICS_V2_DEMO;
 delete process.env.YOUTUBE_RETENTION_APPROVED;
 process.env.YOUTUBE_DERIVED_METRICS_APPROVED='true';
 const {videos,confirmed}=topicDemo();
 const shift=Math.floor(Date.now()/86400000)*86400000-2*86400000-demoEnd;
 const date=d=>new Date(+d+shift);
 for(const id of [1,2])await db.competitor.create({data:{id,name:'Fixture '+id,platform:'youtube',channelId:'f'+id,url:'https://example.test'}});
 for(const {socialMetrics,competitor,aiAnalysis,...v} of videos){
  await db.socialContent.create({data:{...v,publishedAt:date(v.publishedAt),description:'Fixture',contentId:'demo'+v.id,
   socialMetrics:{create:socialMetrics.map(m=>({...m,capturedAt:date(m.capturedAt),likes:0,likesMissing:true,comments:0,commentsMissing:true}))},
   aiAnalysis:aiAnalysis?{create:{...aiAnalysis,category:'demo',contentType:'demo',sentiment:'demo',keywords:[],summary:'demo',targetAudience:'demo',keyMessage:'demo'}}:undefined}})
 }
 const get=async(q='')=>fetch('http://127.0.0.1:'+server.address().port+'/trends'+q);
 const rows=async(q)=>(await(await get(q)).json()).data.rows;
 eq(await rows(),[]);
 process.env.YOUTUBE_RETENTION_APPROVED='true';
 eq((await rows()).every(r=>r.topic===null),true);
 process.env.WF06_CONFIRMED_TOPICS=JSON.stringify(confirmed);
 const [a,b]=await Promise.all([rows(),rows()]);
 eq(a,b);eq(a[0].growth,80);eq(a[0].sampleSize,6);
 eq((await rows('?channel=2')).every(r=>r.scope.channel===2),true);
 eq((await rows('?days=14')).every(r=>r.growth===null),true);
 eq((await get('?days=3')).status,400);
 eq((await get('?channel=0')).status,400);
 eq(await db.trend.count(),0);eq(await db.analyticsAlertV2.count(),0);
 console.log('PASS',checks,'HTTP/PostgreSQL checks');
}
main().finally(async()=>{server.close();await db.$disconnect()});
