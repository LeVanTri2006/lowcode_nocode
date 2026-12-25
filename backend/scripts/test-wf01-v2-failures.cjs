const assert=require('node:assert/strict');
const {PrismaClient}=require('@prisma/client');
const {collectionService}=require('../dist/services/collection');
if(!['postgresql://postgres:wf01-test-only@127.0.0.1:55439/postgres','postgresql://postgres:wf01-test-only@127.0.0.1:55439/wf01verify'].includes(process.env.DATABASE_URL))throw Error('Test database only');
const db=new PrismaClient(),s=collectionService(db);
let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++};
const video=id=>({id,snippet:{title:'Valid',channelId:'UC-test',publishedAt:'2026-12-01T00:00:00Z'},statistics:{viewCount:'123'}});
async function details(batchId,ids){await s.begin({competitorId:2,batchId,limit:ids.length});let t=await s.next(batchId);await s.consume(batchId,{...t,observedAt:new Date().toISOString(),response:{items:ids.map(video).map(v=>({contentDetails:{videoId:v.id}}))}});return s.next(batchId);}
(async()=>{
 const id='mock-errors-001',t=await details(id,['11111111111','22222222222','33333333333','44444444444']);
 const response={items:[video('11111111111'),{...video('22222222222'),snippet:{title:'',channelId:'UC-test'}},{...video('33333333333'),statistics:{viewCount:'99999999999'}}]};
 const payload={...t,response,observedAt:new Date().toISOString()};
 const result=await s.consume(id,payload);
 eq([result.run.stats.metrics,result.run.stats.invalid,result.run.stats.unavailable],[1,2,1]);
 eq(result.run.status,'PARTIAL');
 eq(await db.socialMetric.count({where:{batchId:id}}),1);
 await assert.rejects(s.consume(id,{...payload,revision:999}));checks++;
 const a=await details('concurrent-run-A',['55555555555']),b=await details('concurrent-run-B',['55555555555']);
 await Promise.all([a,b].map(t=>s.consume(t.batchId,{...t,observedAt:new Date().toISOString(),response:{items:[video('55555555555')]}})));
 eq(await db.socialContent.count({where:{contentId:'55555555555'}}),1);
 eq(await db.socialMetric.count({where:{socialContent:{contentId:'55555555555'}}}),2);
 const malformed=await details('malformed-batch',['66666666666']);
 await assert.rejects(s.consume(malformed.batchId,{...malformed,observedAt:new Date().toISOString(),response:{error:'mock 503'}}));checks++;
 eq((await s.next(malformed.batchId)).revision,malformed.revision);
 // Failure after a valid row must roll back that row together with the checkpoint.
 const rollback=await details('rollback-batch',['77777777777','88888888888']);
 await assert.rejects(s.consume(rollback.batchId,{...rollback,observedAt:new Date().toISOString(),response:{items:[video('77777777777'),{...video('88888888888'),contentDetails:{duration:{invalid:true}}}]}}));checks++;
 eq(await db.socialContent.count({where:{contentId:'77777777777'}}),0);
 eq((await s.next(rollback.batchId)).revision,rollback.revision);
 console.log(`PASS ${checks} failure/concurrency/rollback assertions`);
})().finally(()=>db.$disconnect());
