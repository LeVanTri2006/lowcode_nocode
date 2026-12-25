const test=require('node:test'),assert=require('node:assert/strict');
const {monitorVideo,performanceRows}=require('../dist/services/analytics-v2');
const m=(id,h,v,c=12,missing=false)=>({id,capturedAt:new Date(Date.UTC(2026,0,1,h)),views:v,likes:5,comments:c,commentsMissing:missing});
const video=(metrics)=>({id:1,competitorId:2,platform:'youtube',title:'Video',url:'https://youtube.com/watch?v=00000000001',publishedAt:new Date('2026-01-01T00:00:00Z'),socialMetrics:metrics,competitor:{name:'Demo'}});
test('100 to 150 means +50, +50%, actual 2h speed25',()=>{const v=monitorVideo(video([m(2,2,150),m(1,0,100)]));assert.equal(v.signals.views.delta,50);assert.equal(v.signals.views.percent,50);assert.equal(v.signals.views.perHour,25)});
test('missing comments never produce delta or alert; observed zero means -12',()=>{let v=monitorVideo(video([m(2,2,150,0,true),m(1,0,100)]));assert.equal(v.signals.comments.delta,null);assert(!v.alerts.some(a=>a.signal==='comments_growth'));v=monitorVideo(video([m(2,2,150,0,false),m(1,0,100)]));assert.equal(v.signals.comments.delta,-12)});
test('zero baseline no division; zero legacy still observed',()=>{const v=monitorVideo(video([m(2,2,50),m(1,0,0)]));assert.equal(v.signals.views.delta,50);assert.equal(v.signals.views.percent,null);assert.equal(v.signals.views.before,0)});
test('missing history and duplicate timestamps give no rate',()=>{assert.equal(monitorVideo(video([m(1,0,100)])).signals.views.delta,null);const v=monitorVideo(video([m(2,0,150),m(1,0,100)]));assert.equal(v.signals.views.perHour,null);assert.equal(v.alerts.length,0)});
test('three observations required for acceleration',()=>{assert.equal(monitorVideo(video([m(2,1,200),m(1,0,100)])).acceleration.ratio,null);const v=monitorVideo(video([m(3,2,400),m(2,1,200),m(1,0,100)]));assert.equal(v.acceleration.ratio,2);assert(v.alerts.some(a=>a.signal==='views_acceleration'))});
test('median cohort excludes self, same age observed samples only',()=>{const vs=Array.from({length:6},(_,i)=>({...video([m(i+1,48,i===0?30000:10000)]),id:i+1,comparisonGroup:'confirmed-format',comparisonGroupSource:'manual'}));let rows=performanceRows(vs);assert.equal(rows[0].derived.multiplier,3);assert.equal(rows[0].derived.sampleSize,5);assert(!rows[0].derived.sampleIds.includes(1));vs[5].competitorId=99;assert.equal(performanceRows(vs)[0].derived.multiplier,null)});
test('unknown format and current views outside checkpoint never yield score',()=>{const v=video([m(1,100,99999)]);assert.equal(performanceRows([v])[0].derived.multiplier,null);assert.equal(performanceRows([v])[0].derived.engagementPercent,17/99999*100)});
test('engagement requires all observed counters and positive denominator',()=>{
 const v=video([m(1,48,100,0,true)]);assert.equal(performanceRows([v])[0].derived.engagementPercent,null);
 v.socialMetrics[0].commentsMissing=false;assert.equal(performanceRows([v])[0].derived.engagementPercent,5);
 v.socialMetrics[0].views=0;assert.equal(performanceRows([v])[0].derived.engagementPercent,null);
});
test('policy gate removes every calculated signal and alert',()=>{
 const v=video([m(3,2,400),m(2,1,200),m(1,0,100)]);
 const row=monitorVideo(v,undefined,false);assert.equal(row.signals.views.delta,null);assert.equal(row.acceleration.ratio,null);assert.equal(row.alerts.length,0);assert.equal(row.signals.views.after,400);
 const p=performanceRows([v],false)[0];assert.equal(p.derived.multiplier,null);assert.equal(p.derived.engagementPercent,null);assert.equal(p.derived.reason,'POLICY_NOT_CONFIRMED');
});
test('no current views substituted for missing 24/48/72h, even in confirmed group',()=>{
 const v={...video([m(1,100,99999)]),comparisonGroup:'same',comparisonGroupSource:'manual',durationIso:'PT30S'};
 const p=performanceRows([v])[0];assert.equal(p.derived.multiplier,null);assert.equal(p.derived.reason,'NO_OBSERVED_CHECKPOINT');
});
test('same timestamp prevents acceleration and a missing third snapshot cannot be skipped',()=>{
 assert.equal(monitorVideo(video([m(3,2,400),m(2,1,200),m(1,1,100)])).acceleration.ratio,null);
 const prior=m(1,0,100);prior.viewsMissing=true;assert.equal(monitorVideo(video([m(3,2,400),m(2,1,200),prior])).acceleration.ratio,null);
});
test('confirmed group, platform and publication window all constrain sample',()=>{
 const vs=Array.from({length:6},(_,i)=>({...video([m(i+1,48,10000)]),id:i+1,comparisonGroup:'same',comparisonGroupSource:'manual'}));
 for(const field of ['comparisonGroup','comparisonGroupSource','platform']){
  const changed=vs.map(x=>({...x}));changed[5][field]='different';assert.equal(performanceRows(changed)[0].derived.sampleSize,4);assert.equal(performanceRows(changed)[0].derived.multiplier,null);
 }
});
test('zero median produces no multiplier and per-video observed zero remains included',()=>{
 const vs=Array.from({length:6},(_,i)=>({...video([m(i+1,48,i===0?30000:0)]),id:i+1,comparisonGroup:'same',comparisonGroupSource:'manual'}));
 const p=performanceRows(vs)[0];assert.equal(p.derived.sampleSize,5);assert.equal(p.derived.median,0);assert.equal(p.derived.multiplier,null);assert.equal(p.derived.reason,'ZERO_BASELINE');
});
test('same-age observations expose sample timestamps and conflicting duplicates are excluded',()=>{
 const vs=Array.from({length:6},(_,i)=>({...video([m(i+1,48,10000)]),id:i+1,comparisonGroup:'same',comparisonGroupSource:'manual'}));
 const p=performanceRows(vs)[0];assert(p.derived.samples.every(s=>s.ageHours===48&&s.capturedAt));
 vs[5].socialMetrics.push(m(99,48,20000));assert.equal(performanceRows(vs)[0].derived.sampleSize,4);
});
test('invalid or decreasing view counts never create acceleration alerts',()=>{
 const v=video([m(3,2,90),m(2,1,200),m(1,0,100)]);assert.equal(monitorVideo(v).signals.views.delta,-110);assert.equal(monitorVideo(v).acceleration.ratio,null);
 v.socialMetrics[0].capturedAt='bad timestamp';assert.equal(monitorVideo(v).signals.views.delta,null);assert.equal(monitorVideo(v).alerts.length,0);
});
test('observations before publication cannot form rates or acceleration',()=>{
 const v=video([m(3,2,400),m(2,1,200),m(1,0,100)]);
 v.publishedAt=new Date('2027-01-01T00:00:00Z');
 const row=monitorVideo(v);
 assert.equal(row.signals.views.delta,null);
 assert.equal(row.signals.views.reason,'INVALID_OBSERVATION_TIME');
 assert.equal(row.acceleration.ratio,null);
 assert.equal(row.alerts.length,0);
});
test('acceleration alert preserves observed interval evidence for stored alerts',()=>{
 const row=monitorVideo(video([m(3,2,400),m(2,1,200),m(1,0,100)]));
 const alert=row.alerts.find(a=>a.signal==='views_acceleration');
 assert.equal(alert.evidence.before,200);assert.equal(alert.evidence.after,400);
 assert.equal(alert.evidence.hours,1);assert.equal(alert.evidence.earlierMetricId,1);
});
test('publication distance over 90 days excludes otherwise comparable peers',()=>{
 const vs=Array.from({length:6},(_,i)=>({...video([m(i+1,48,10000)]),id:i+1,comparisonGroup:'same',comparisonGroupSource:'manual'}));
 vs[5].publishedAt=new Date('2026-05-01T00:00:00Z');
 vs[5].socialMetrics[0].capturedAt=new Date('2026-05-03T00:00:00Z');
 const p=performanceRows(vs)[0];assert.equal(p.derived.sampleSize,4);assert.equal(p.derived.multiplier,null);
});
test('2.5x excludes wrong age, group and duplicate peers',()=>{
 const vs=[1500,400,500,600,700,800,99999,99999].map((views,i)=>({...video([m(i+1,i===6?72:48,views)]),id:i+1,comparisonGroup:i===7?'other':'same',comparisonGroupSource:'manual'}));
 const d=performanceRows([...vs,vs[1]])[0].derived;
 assert.deepEqual([d.sampleSize,d.median,d.multiplier,d.targetMetricId],[5,600,2.5,1]);
});
test('ambiguous previous observation cannot trigger growth',()=>{
 const row=monitorVideo(video([m(1,47,1500),m(2,47,500),m(3,48,1500)]));
 assert.equal(row.signals.views.delta,null);assert.equal(row.alerts.length,0);
});
