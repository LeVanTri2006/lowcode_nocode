const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const wf=JSON.parse(fs.readFileSync(require('node:path').resolve(__dirname,'../../workflows/WF01 V2 Core.json')));
assert.equal(wf.active,false);assert(wf.nodes.find(n=>n.name==='Refresh Schedule').disabled);
assert(!wf.nodes.some(n=>/gemini|ollama|WF03|dasadasd/i.test(JSON.stringify(n))));
const code=wf.nodes.find(n=>n.name==='Retry Decision').parameters.jsCode;
let previous=null;const task={revision:4,url:'https://mock.test'};
function decision(status,body){return vm.runInNewContext('(function(){'+code+'})()',{$json:{statusCode:status,body},$:name=>({isExecuted:!!previous,last:()=>({json:name==='Dispatch'?task:previous})})})[0].json;}
for(let i=1;i<=4;i++){previous=decision(503,{});assert.equal(previous.retry,i<=3);assert.equal(previous.delay,2**i);}
previous=null;let r=decision(403,{error:{errors:[{reason:'quotaExceeded'}]}});assert.equal(r.retry,false);assert.equal(r.reason,'quota');
r=decision(200,{items:[]});assert.equal(r.failed,false);
for(const n of wf.nodes.filter(n=>n.type.endsWith('code')))new Function(n.parameters.jsCode);
const targetNames=new Set(wf.nodes.map(n=>n.name));for(const v of Object.values(wf.connections))for(const branch of v.main)for(const edge of branch||[])assert(targetNames.has(edge.node));
console.log('PASS workflow structure, code syntax, AI isolation, backoff 2/4/8s, retry cap and quota pause');

const youtube=wf.nodes.find(n=>n.name==='YouTube Request');
const expression=youtube.parameters.url.slice(3,-2);
const checkUrl=new Function('$json','return '+expression);
assert.equal(checkUrl({url:'https://www.googleapis.com/youtube/v3/videos?id=test'}),'https://www.googleapis.com/youtube/v3/videos?id=test');
for(const url of ['http://www.googleapis.com/youtube/v3/videos?id=x','https://evil.test/youtube/v3/videos?id=x','https://www.googleapis.com.evil.test/youtube/v3/videos?id=x','https://user@www.googleapis.com/youtube/v3/videos?id=x','https://www.googleapis.com/youtube/v3/other?id=x','https://www.googleapis.com/youtube/v3/videos?id=x#fragment','https://www.googleapis.com:443/youtube/v3/videos?id=x'])assert.throws(()=>checkUrl({url}));
assert.equal(youtube.parameters.options.redirect.redirect.followRedirects,false);
console.log('PASS HTTPS endpoint allowlist, URL attacks rejected, redirects disabled');
