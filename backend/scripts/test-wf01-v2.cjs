const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { collectionService, validateWf02 } = require('../dist/services/collection');
if (!['postgresql://postgres:wf01-test-only@127.0.0.1:55439/postgres','postgresql://postgres:wf01-test-only@127.0.0.1:55439/wf01verify'].includes(process.env.DATABASE_URL)) throw Error('Test database only');
const db = new PrismaClient();
const service = collectionService(db);
let checks = 0;
const check = (a,b) => { assert.deepEqual(a,b); checks++; };
let failOnce = false;
const mock = async url => {
  const u=new URL(url);
  if (failOnce) { failOnce=false; throw Error('mock interruption'); }
  if (u.pathname.endsWith('/channels')) return {items:[{id:'UC-test',contentDetails:{relatedPlaylists:{uploads:'uploads-test'}}}]};
  if (u.pathname.endsWith('/playlistItems')) {
    const start=Number(u.searchParams.get('pageToken')||0), size=Number(u.searchParams.get('maxResults'));
    check(size<=50,true);
    return {items:Array.from({length:Math.min(size,120-start)},(_,i)=>({contentDetails:{videoId:String(start+i).padStart(11,'0')}})), ...(start+size<120?{nextPageToken:String(start+size)}:{})};
  }
  const ids=u.searchParams.get('id').split(',');check(ids.length<=50,true);
  return {items:ids.map(id=>({id,snippet:{channelId:'UC-test',title:'Mock video',publishedAt:'2026-12-01T00:00:00Z'},statistics:{viewCount:id==='00000000000'?'0':'100',...(id==='00000000001'?{}:{likeCount:'0'}),commentCount:'5'},contentDetails:{duration:'PT10M'}}))};
};
async function step(id, concurrent=false) {
 const task=await service.next(id);if(task.done)return false;
 const response=await mock(task.url);
 const payload={...task,response,observedAt:new Date().toISOString()};
 if(concurrent) await Promise.all([service.consume(id,payload),service.consume(id,payload)]);
 else await service.consume(id,payload);
 return true;
}
async function drive(id, concurrent=false){let limit=100;while(await step(id,concurrent)){if(!--limit)throw Error('Loop');}}
(async()=>{
 await db.competitor.create({data:{name:'test',platform:'youtube',channelId:'UC-test',url:'https://example.test'}});
 await db.competitor.create({data:{name:'not selected',platform:'youtube',channelId:'UC-other',url:'https://example.test'}});
 await assert.rejects(service.begin({batchId:'missing-scope'}));checks++;
 await assert.rejects(service.begin({batchId:'unknown-scope',competitorId:999999}));checks++;
 await service.begin({competitorId:2,batchId:'mock-batch-A'});
 await drive('mock-batch-A',true);
 check([await db.socialContent.count(),await db.socialMetric.count()],[121,121]); // one pre-migration sentinel
 await service.begin({competitorId:2,batchId:'mock-batch-A'});await drive('mock-batch-A');
 check(await db.socialMetric.count(),121);
 await assert.rejects(service.begin({competitorId:3,batchId:'mock-batch-A'}));checks++;
 await assert.rejects(service.begin({competitorId:2,batchId:'mock-batch-A',limit:50}));checks++;
 await service.begin({competitorId:2,batchId:'mock-batch-B'});
 await step('mock-batch-B');failOnce=true;
 await assert.rejects(step('mock-batch-B'));checks++;
 const checkpoint=(await service.next('mock-batch-B')).revision;
 check(checkpoint,1);
 await drive('mock-batch-B');
 check([await db.socialContent.count(),await db.socialMetric.count()],[121,241]);
 const missing=await db.socialMetric.findFirst({where:{batchId:'mock-batch-A',socialContent:{contentId:'00000000001'}}});check(missing.likesMissing,true);
 const zero=await db.socialMetric.findFirst({where:{batchId:'mock-batch-A',socialContent:{contentId:'00000000000'}}});check([zero.views,zero.viewsMissing,zero.likes,zero.likesMissing],[0,false,0,false]);
 check(validateWf02({id:'bad'},'UC-test').processing_status,'ignored_invalid');
 await db.socialContent.updateMany({data:{nextMetricAt:new Date('2000-01-01')}});
 await service.begin({competitorId:2,batchId:'mock-refresh',mode:'refresh',limit:1});await drive('mock-refresh');
 check(await db.socialMetric.count({where:{batchId:'mock-refresh'}}),120);
 check(await db.socialMetric.count({where:{batchId:null}}),1);
 await service.begin({competitorId:2,batchId:'not-due-refresh',mode:'refresh'});await drive('not-due-refresh');
 check(await db.socialMetric.count({where:{batchId:'not-due-refresh'}}),0);
 check((await db.collectionRun.findUnique({where:{id:'mock-batch-A'}})).status,'COMPLETED');
 console.log(`PASS ${checks} assertions; A=120, replay=120, B=240 (plus one historical sentinel); concurrent replay, interruption, refresh, zero/missing verified`);
})().finally(()=>db.$disconnect());
