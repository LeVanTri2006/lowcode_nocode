const assert=require('node:assert/strict');
process.env.AUTH_USERNAME='test';process.env.AUTH_PASSWORD_HASH=`scrypt$16384$8$1$${Buffer.alloc(16,1).toString('base64url')}$${Buffer.alloc(64,2).toString('base64url')}`;process.env.AUTH_ROLE='operator';process.env.SESSION_SECRET='test-session-secret-that-is-long-enough-123';process.env.AUTH_ALLOWED_ORIGINS='http://localhost:5173';process.env.WF01_V2_ENABLED='true';
const {createWorkflowRunHandler}=require('../dist/routes/workflow-runs');
const {dispatchWf01Webhook}=require('../dist/services/wf01Webhook');
async function call(body){let sent;const req={body,get:()=> 'http://localhost:5173'},res={statusCode:200,status(v){this.statusCode=v;return this},json(v){this.body=v;return this}};await createWorkflowRunHandler(async(u,t,o)=>{sent=o.body})(req,res);return {sent,res};}
(async()=>{
 const body={competitorId:2,batchId:'stable-api-batch',mode:'initial',limit:120};let r=await call(body);assert.equal(r.res.statusCode,202);assert.deepEqual(r.sent,body);assert.equal(r.res.body.data.batchId,body.batchId);
 r=await call({batchId:'x'});assert.equal(r.res.statusCode,400);assert.equal(r.sent,undefined);
 r=await call({competitorId:2});assert.match(r.sent.batchId,/^[a-f0-9-]{36}$/);assert.equal(r.sent.mode,'refresh');
 await dispatchWf01Webhook('https://mock.test/webhook','mock-only',{body,fetchImpl:async(url,options)=>{assert.deepEqual(JSON.parse(options.body),body);assert.equal(options.headers['Content-Type'],'application/json');return {ok:true,status:200}}});
 console.log('PASS V2 operator dispatch body, stable ID, generated ID, invalid input and JSON webhook payload');
})().catch(e=>{console.error(e);process.exitCode=1});
