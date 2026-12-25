// Only this service has provider keys. The core network has no Internet route.
const fs=require('node:fs'),http=require('node:http'),{isDeepStrictEqual}=require('node:util');
const {createHash}=require('node:crypto');
const model='gemini-3.5-flash-lite';
const hash=s=>createHash('sha256').update(s).digest('hex');
const requireOk=(ok,reason='REJECTED')=>{if(!ok)throw Error(reason)};
const caps={WF01:5,WF03:5,WF06:1,WF07:1,WF08:1,WF09:1,WF10:1};
const localDay=ms=>new Date(ms+7*3600000).toISOString().slice(0,10);
function dailyRows(rows,now=Date.now()){
  return rows.filter(r=>r.at&&localDay(Date.parse(r.at))===localDay(now));
}
function reserve(rows,workflow,key,retry=false,scope,legacy){
  const used=rows.filter(r=>r.state==='RESERVED'&&r.workflow===workflow&&(r.scope??legacy)===scope);
  if(retry){
    const narrative=/^WF(06|07|08|09|10)$/.test(workflow);
    requireOk(used.some(r=>r.key===key&&!r.retry)&&
      rows.some(r=>r.workflow===workflow&&r.key===key&&(r.scope??legacy)===scope&&
        (narrative?r.state==='HTTP_400'&&r.http===400:workflow==='WF03'&&r.state==='RECEIVED'&&r.http===200)),'INVALID_RETRY');
    requireOk(!used.some(r=>r.retry),'RETRY_QUOTA_LOCKED');
    return;
  }
  requireOk(Object.hasOwn(caps,workflow)&&used.filter(r=>!r.retry).length<caps[workflow],'QUOTA_LOCKED');
  requireOk(!used.some(r=>r.key===key),'DUPLICATE');
}
function youtube(url,channel){
  const u=new URL(url);
  requireOk(u.origin==='https://www.googleapis.com'&&!u.username&&!u.password&&!u.hash);
  const op=u.pathname.split('/').at(-1);
  requireOk(u.pathname==='/youtube/v3/'+op);
  const params=Object.fromEntries(u.searchParams);
  if(op==='channels')requireOk(params.id===channel&&params.part==='contentDetails');
  else if(op==='playlistItems')requireOk(params.maxResults==='5'&&params.playlistId&&!params.pageToken);
  else requireOk(op==='videos'&&/^[\w-]{11}(,[\w-]{11}){0,4}$/.test(params.id));
  return op;
}
function gemini(workflow,input,claim){
  requireOk(claim.workflow===workflow&&claim.model===model&&input.model===model);
  const generationConfig={responseMimeType:'application/json',maxOutputTokens:2048};
  if(claim.schema)generationConfig.responseJsonSchema=claim.schema;
  const expected={contents:[{role:'user',parts:[{text:claim.prompt}]}],generationConfig};
  requireOk(isDeepStrictEqual(input.body,expected),'PAYLOAD_MISMATCH');
  return expected;
}
function nativeRequest(body){
  const text=body.contents?.[0]?.parts?.[0]?.text;
  requireOk(body.contents?.length===1&&body.contents[0].parts.length===1&&typeof text==='string','PAYLOAD_MISMATCH');
  const input=JSON.parse(text);
  requireOk(input.workflow!=='WF01'&&Object.hasOwn(caps,input.workflow)&&input.model===model&&typeof input.prompt==='string');
  return input;
}
function credentialKey(url,headers,token,hostKey){
  const key=headers['x-goog-api-key']||url.searchParams.get('key');
  requireOk(typeof key==='string'&&/^[A-Za-z0-9._-]{20,512}$/.test(key),'INVALID_KEY_FORMAT');
  const resolved=key===hash('native:'+token)?hostKey:key;
  requireOk(resolved,'MISSING_GEMINI_KEY');
  return resolved;
}
function aiEnabled(cfg){
  return cfg.retention===true && Date.now()<cfg.expires &&
    (cfg.localWeb===true || (cfg.derived===true&&cfg.transfer===true));
}
function start(){
  const cfg=JSON.parse(fs.readFileSync('/keys/provider.json','utf8'));
  if(cfg.vps)Object.assign(caps,{WF01:12,WF03:10,WF06:4,WF07:4,WF08:4,WF09:4,WF10:1});
  const token=process.env.LAB_TOKEN;
  requireOk(token&&cfg.youtube);
  const log='/ledger/requests.jsonl';
  const history=fs.readFileSync(log,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
  const activeRows=()=>cfg.vps?dailyRows(history):history;
  const fd=fs.openSync(log,'a');
  function save(row){
    const entry={...row,at:new Date().toISOString()};
    fs.writeFileSync(fd,JSON.stringify(entry)+'\n');fs.fsyncSync(fd);history.push(entry);
  }
  async function internal(path){
    const r=await fetch('http://app:3000/api/'+path,{headers:{'x-workflow-token':token},redirect:'error',signal:AbortSignal.timeout(5000)});
    requireOk(r.ok,'STALE_REQUEST');
    return r.json();
  }
  async function send(workflow,input,providerKey=cfg.gemini){
    requireOk(Date.now()<cfg.expires&&cfg.retention,'EXPIRED');
    requireOk(/^\d+$/.test(input.executionId));
    let url,options,details={},key;
    if(workflow==='WF01'){
      requireOk(/^[\w-]{8,100}$/.test(input.batchId));
      const {data}=await internal('collection-runs/'+input.batchId+'/next');
      requireOk(!data.done&&data.taskKey===input.taskKey&&data.revision===input.revision);
      url=data.url;
      const scope=cfg.localWeb||cfg.vps?data.channelId:cfg.channel;
      requireOk(/^UC[\w-]{22}$/.test(scope)&&scope===data.channelId);
      const op=youtube(url,scope);
      key=hash(op==='videos'?input.batchId+':'+data.taskKey:url);
      details={op,scope};
      options={headers:{'x-goog-api-key':cfg.youtube}};
    }else{
      requireOk(providerKey&&aiEnabled(cfg)&&/^[a-f0-9]{64}$/.test(input.taskKey));
      key=input.taskKey;
      const claim=await internal('ai-v2/internal/claim/'+key);
      // Never forward untrusted node options. Rebuild the approved schema and
      // verify the original prompt before reserving a provider request.
      const generationConfig={responseMimeType:'application/json',maxOutputTokens:2048};
      if(claim.schema)generationConfig.responseJsonSchema=claim.schema;
      const body=gemini(workflow,{model:input.model,body:{
        contents:[{role:'user',parts:[{text:input.prompt}]}],generationConfig}},claim);
      url='https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent';
      options={method:'POST',headers:{'content-type':'application/json','x-goog-api-key':providerKey},body:JSON.stringify(body)};
      requireOk(typeof claim.quotaScope==='string'&&claim.quotaScope.length>0);
      details={scope:claim.quotaScope,retry:claim.retry===true,model,promptVersion:claim.promptVersion,structured:!!claim.schema};
    }
    const row={workflow,key,executionId:input.executionId,...details};
    requireOk(Date.now()<cfg.expires,'EXPIRED');
    const rows=activeRows();
    reserve(rows,workflow,key,details.retry,details.scope,['WF01','WF03'].includes(workflow)?cfg.channel:'all');
    save({...row,state:'RESERVED'});
    let status=0;
    try{
      const request=()=>fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(18000)});
      let response=await request();
      // One bounded retry for a definite temporary YouTube rejection only.
      if(workflow==='WF01'&&response.status===503&&!response.headers.has('retry-after')&&
        activeRows().filter(r=>r.workflow===workflow&&r.state==='RESERVED'&&(r.scope??cfg.channel)===details.scope).length<caps.WF01){
        save({...row,http:503,state:'RETRY_503'});
        await response.body?.cancel();
        await new Promise(resolve=>setTimeout(resolve,2000));
        requireOk(Date.now()<cfg.expires,'EXPIRED');
        reserve(activeRows(),workflow,key+':retry',false,details.scope,cfg.channel);
        save({...row,key:key+':retry',state:'RESERVED'});
        response=await request();
      }
      status=response.status;
      if(!response.ok&&workflow!=='WF01'){
        // Persist only known error categories. Never log provider text, keys or prompts.
        const error=await response.json().then(x=>x?.error).catch(()=>null);
        const message=String(error?.message??'');
        if(/schema|enum|constraint/i.test(message))row.reason='SCHEMA';
        else if(/api.key/i.test(message))row.reason='API_KEY';
        else if(/model/i.test(message))row.reason='MODEL';
        else if(['INVALID_ARGUMENT','RESOURCE_EXHAUSTED','PERMISSION_DENIED'].includes(error?.status))row.reason=error.status;
      }
      requireOk(response.ok,'HTTP_'+status);
      const json=await response.json();
      let result;
      if(workflow==='WF01'){
        requireOk(Array.isArray(json.items)&&json.items.length<=5,'INVALID_RESPONSE');
        result={items:json.items};
      }else{
        const first=json.candidates?.[0];
        requireOk(first?.finishReason==='STOP','FINISH_REASON');
        requireOk(first.content?.parts?.length===1&&typeof first.content.parts[0].text==='string','INVALID_RESPONSE');
        result={content:first.content,finishReason:first.finishReason};
      }
      save({...row,http:status,state:'RECEIVED'});
      return {result,status};
    }catch(e){
      const state=e.name==='TimeoutError'?'TIMEOUT':/^HTTP_\d+$|^FINISH_REASON$|^INVALID_RESPONSE$/.test(e.message)?e.message:'PROVIDER_ERROR';
      save({...row,http:status,state});
      return {status:workflow==='WF01'?(status>=400?status:502):200,result:{error:{statusCode:status,message:state}}};
    }
  }
  http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.url==='/health')return res.end('{}');
    const url=new URL(req.url,'http://gateway:8080');
    const auth=req.headers['x-workflow-token']===token;
    if(auth&&req.url==='/status')return res.end(JSON.stringify({caps,rows:activeRows(),configured:{youtube:!!cfg.youtube,gemini:!!cfg.gemini||history.some(r=>r.model)}}));
    const native=url.pathname.startsWith('/v1beta/')||url.pathname.startsWith('/v1/')||url.pathname.startsWith('/models/');
    let workflow,executionId;
    try{
      let providerKey;
      if(native){
        providerKey=credentialKey(url,req.headers,token,cfg.gemini);
        // The dropdown lists only the model enabled by this pilot. Listing is local.
        if(req.method==='GET'&&/^\/v1(?:beta)?\/models\/?$/.test(url.pathname)&&providerKey)
          return res.end(JSON.stringify({models:[{name:'models/'+model,displayName:model,supportedGenerationMethods:['generateContent']}]}));
        requireOk(url.pathname.endsWith('/'+model+':generateContent')&&providerKey);
      }else requireOk(auth&&req.url==='/WF01');
      requireOk(req.method==='POST');
      let raw='';req.setEncoding('utf8');
      for await(const chunk of req){raw+=chunk;requireOk(raw.length<200000)}
      const input=native?nativeRequest(JSON.parse(raw)):JSON.parse(raw);
      workflow=native?input.workflow:'WF01';
      executionId=input.executionId;
      const {status,result}=await send(workflow,input,providerKey);
      res.statusCode=native&&result.error?(result.error.statusCode>=400?result.error.statusCode:502):status;
      res.end(JSON.stringify(native&&!result.error?{candidates:[{...result,index:0}]}:result));
    }catch(e){
      if(workflow&&/^\d+$/.test(executionId)&&['QUOTA_LOCKED','DUPLICATE','STALE_REQUEST','PAYLOAD_MISMATCH'].includes(e.message)){
        save({workflow,executionId,state:e.message});
      }
      res.statusCode=403;
      res.end(JSON.stringify({error:{message:['MISSING_GEMINI_KEY','INVALID_KEY_FORMAT','EXPIRED','QUOTA_LOCKED','DUPLICATE','PAYLOAD_MISMATCH','STALE_REQUEST'].includes(e.message)?e.message:'REJECTED'}}));
    }
  }).listen(8080);
}
if(require.main===module)start();
module.exports={dailyRows,aiEnabled,credentialKey,reserve,youtube,gemini,nativeRequest};
