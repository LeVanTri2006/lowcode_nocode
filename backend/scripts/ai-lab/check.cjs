const assert=require('node:assert/strict');
const db=require('./dist/prisma/client').prisma;
async function main(){
 assert.equal(new URL(process.env.DATABASE_URL).hostname,'pg');
 assert.equal(new URL(process.env.DATABASE_URL).pathname,'/fixture');
 const request=async(path,body={})=>fetch('http://localhost:3000/api/ai-v2/internal/'+path,{
   method:'POST',headers:{'x-workflow-token':process.env.COLLECTION_SERVICE_TOKEN,'content-type':'application/json'},body:JSON.stringify(body)});
 const before=await db.aiAnalysis.findMany({orderBy:{id:'asc'}});
 assert.equal(before.length,5);
 assert.equal(await db.report.count(),0);
 await assert.rejects(db.$transaction(async tx=>{
   await tx.aiAnalysis.update({where:{id:before[0].id},data:{topic:'rollback'}});
   throw Error('fixture-rollback');
 }),/fixture-rollback/);
 assert.deepEqual(await db.aiAnalysis.findMany({orderBy:{id:'asc'}}),before);
 const prepare=()=>request('stages/6/prepare',{days:7,channel:1});
 const responses=await Promise.all([prepare(),prepare()]);
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
 const owner=await responses.find(r=>r.ok).json();
 assert(owner.shouldCall);
 await db.aiTaskV2.update({where:{key:owner.taskKey},data:{leaseUntil:new Date(0)}});
 assert.equal((await (await request('recover')).json()).count,1);
 assert.equal((await request('complete',{...owner,response:{}})).status,409);
 assert.equal((await (await prepare()).json()).state,'INTERRUPTED');
 const other=await (await request('stages/6/prepare',{days:14,channel:9999})).json();
 assert.notEqual(other.key,owner.key);
 assert.equal(other.shouldCall,false);
 console.log('Rollback, scope, lease, recovery and late callback verified');
}
main().finally(()=>db.$disconnect());
