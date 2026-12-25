const test=require('node:test'),assert=require('node:assert/strict');
const {topicDemo,demoEnd}=require('../dist/services/trends-demo');
const {trendReport}=require('../dist/services/trends-v2');
const report=({videos,confirmed}=topicDemo(),channel,allowed=true)=>trendReport(videos,7,demoEnd,channel,confirmed,true,allowed);
const camera=f=>report(f).rows.find(r=>r.topic==='Camera điện thoại');
test('equal age and duration cohorts',()=>{
 const rows=report().rows;
 assert.deepEqual([camera().growth,camera().status,camera().sampleSize],[80,'rising',6]);
 assert.equal(rows.find(r=>r.topic==='Pin và sạc').growth,-40);
 assert.equal(rows.find(r=>r.topic==='Tai nghe').reason,'ZERO_BASELINE');
 assert.equal(rows.find(r=>r.topic==='Laptop').status,'insufficient');
 assert.equal(rows.find(r=>!r.topic).findingId,null);
});
test('missing, tied, different age or other scope cannot complete sample',()=>{
 for(const edit of [v=>v.socialMetrics[0].viewsMissing=true,v=>v.socialMetrics.push(v.socialMetrics[0]),v=>v.socialMetrics[0].capturedAt=v.publishedAt,v=>v.competitorId=2,v=>v.comparisonGroup='other',v=>v.publishedAt=new Date(0)]){
  const f=topicDemo();edit(f.videos[0]);assert.equal(camera(f).growth,null)
 }
});
test('replay, duplicates, changed evidence',()=>{
 const f=topicDemo(),id=camera(f).findingId;
 f.videos.push(f.videos[0]);f.videos.reverse();assert.equal(camera(f).findingId,id);
 f.videos[0].socialMetrics[0].views++;assert.notEqual(camera(f).findingId,id)
});
test('empty period, policy and review',()=>{
 assert.equal(report(topicDemo(),999).reason,'EMPTY_PERIOD');
 assert.deepEqual(report(topicDemo(),1,false).rows,[]);
 const f=topicDemo();f.confirmed={};assert(report(f).rows.every(r=>!r.topic&&!r.findingId));
});

test('one high observation can stand out without establishing direction',()=>{
 const row=report().rows.find(r=>r.topic==='Laptop');
 assert.equal(row.highlighted,true);assert.equal(row.growth,null);
 assert.equal(row.videos[0].observations[0].views,90000);
});
