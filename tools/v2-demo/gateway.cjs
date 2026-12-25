// Only this service has provider keys. The core network has no Internet route.
const fs=require('node:fs'),http=require('node:http'),tls=require('node:tls'),{isDeepStrictEqual}=require('node:util');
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
        (narrative?['HTTP_400','HTTP_503','HTTP_429','TIMEOUT','RECEIVED'].includes(r.state):workflow==='WF03'&&r.state==='RECEIVED'&&r.http===200)),'INVALID_RETRY');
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
  const generationConfig={responseMimeType:'application/json',maxOutputTokens:4096};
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
function escHtml(s){
  return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
const signalLabels={views_growth:'Tăng lượt xem',likes_growth:'Tăng lượt thích',comments_growth:'Tăng bình luận',views_acceleration:'Lượt xem tăng tốc'};
function formatAlertEmailHtml({alerts,thresholds,testMode,executionId}){
  const num=v=>v==null?'—':Number(v).toLocaleString('vi-VN',{maximumFractionDigits:2});
  const rows=(alerts||[]).map(a=>{
    const sev=a.severity==='high'?'<span style="background:#fde8e8;color:#b42318;padding:2px 8px;border-radius:10px;font-weight:600">Cao</span>':'<span style="background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:10px;font-weight:600">Vừa</span>';
    const link=a.url&&/^https?:\/\//i.test(a.url)?`<a href="${escHtml(a.url)}" style="color:#155e96;font-weight:600;text-decoration:none">${escHtml(a.title||'Video')}</a>`:escHtml(a.title||'Video');
    const pct=a.percent!=null?` (+${num(a.percent)}%)`:'';
    const hrs=a.hours!=null?`${num(a.hours)} giờ`:'—';
    return `<tr><td style="padding:10px;border-bottom:1px solid #e5e7eb">${sev}</td><td style="padding:10px;border-bottom:1px solid #e5e7eb"><b>${escHtml(signalLabels[a.signal]||a.signal)}</b><br/><span style="color:#64748b;font-size:12px">${escHtml(a.competitorName||'Đối thủ')}</span></td><td style="padding:10px;border-bottom:1px solid #e5e7eb">${link}</td><td style="padding:10px;border-bottom:1px solid #e5e7eb">${num(a.before)} → <b>${num(a.after)}</b>${pct}<br/><span style="color:#64748b;font-size:12px">Khoảng đo: ${hrs}</span></td></tr>`;
  }).join('');
  const th=thresholds?`Mức tăng tối thiểu: <b>${num(thresholds.minAbsolute)}</b> · Tỷ lệ tối thiểu: <b>${num(thresholds.minPercent)}%</b>`:'';
  const badge=testMode?'<p style="background:#e0f2fe;color:#075985;padding:10px 14px;border-radius:8px;margin:0 0 16px"><b>Đây là email kiểm tra</b> từ trang WF05 để xác nhận kết nối Gmail hoạt động.</p>':'';
  return `<!DOCTYPE html><html lang="vi"><meta charset="utf-8"><body style="font-family:Arial,sans-serif;color:#1e293b;line-height:1.5;max-width:720px;margin:0 auto;padding:20px">
<div style="background:#0f4c81;color:#fff;padding:18px 22px;border-radius:12px 12px 0 0"><h2 style="margin:0;font-size:19px">Cảnh báo biến động đối thủ (WF05)</h2><p style="margin:6px 0 0;font-size:13px;opacity:.9">AI Competitive Analysis · ${new Date().toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}${executionId?' · Execution #'+escHtml(executionId):''}</p></div>
<div style="border:1px solid #e2e8f0;border-top:0;padding:20px;border-radius:0 0 12px 12px">${badge}
<p style="margin:0 0 12px">Hệ thống phát hiện <b>${(alerts||[]).length} tín hiệu</b> vượt ngưỡng cảnh báo. ${th}</p>
<table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr style="background:#f8fafc;text-align:left"><th style="padding:10px;border-bottom:2px solid #cbd5e1">Mức độ</th><th style="padding:10px;border-bottom:2px solid #cbd5e1">Tín hiệu</th><th style="padding:10px;border-bottom:2px solid #cbd5e1">Video</th><th style="padding:10px;border-bottom:2px solid #cbd5e1">Biến động</th></tr></thead><tbody>${rows}</tbody></table>
<p style="margin:18px 0 0;font-size:12px;color:#64748b">Email tự động từ luồng giám sát WF05. Các cảnh báo trùng cặp số đo được hệ thống tự động lọc để tránh gửi lặp.</p></div></body></html>`;
}
function sendGmailSmtp({user,appPassword,to,subject,html,host='smtp.gmail.com',port=465,rejectUnauthorized=true}){
  return new Promise((resolve,reject)=>{
    const clean=s=>String(s).replace(/[\r\n]+/g,' ').trim();
    const fromAddr=clean(user),toAddr=clean(to);
    if(!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(fromAddr)||!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(toAddr))
      return reject(Error('INVALID_EMAIL'));
    const sock=tls.connect({host,port,servername:host,rejectUnauthorized});
    sock.setTimeout(15000);
    let buf='',pending=null,done=false;
    const fail=err=>{if(!done){done=true;sock.destroy();reject(err);}};
    sock.on('error',fail);
    sock.on('timeout',()=>fail(Error('SMTP_TIMEOUT')));
    sock.on('data',chunk=>{
      buf+=chunk.toString('utf8');
      while(pending){
        const idx=buf.indexOf('\r\n');
        if(idx<0)break;
        const line=buf.slice(0,idx);
        buf=buf.slice(idx+2);
        if(/^\d{3} /.test(line)){
          const cb=pending;pending=null;
          cb(Number(line.slice(0,3)),line);
        }
      }
    });
    const waitCode=(expected)=>new Promise((res,rej)=>{
      pending=(code,line)=>{if(code===expected)res(line);else rej(Error('SMTP_'+code));};
    });
    const cmd=async(line,expected)=>{sock.write(line+'\r\n');return waitCode(expected);};
    (async()=>{
      await waitCode(220);
      await cmd('EHLO localhost',250);
      await cmd('AUTH LOGIN',334);
      await cmd(Buffer.from(fromAddr,'utf8').toString('base64'),334);
      await cmd(Buffer.from(String(appPassword),'utf8').toString('base64'),235);
      await cmd(`MAIL FROM:<${fromAddr}>`,250);
      await cmd(`RCPT TO:<${toAddr}>`,250);
      await cmd('DATA',354);
      const subj='=?UTF-8?B?'+Buffer.from(clean(subject),'utf8').toString('base64')+'?=';
      const bodyB64=Buffer.from(String(html),'utf8').toString('base64').replace(/.{1,76}/g,'$&\r\n');
      const msg=[
        `From: "AI Competitive Analysis WF05" <${fromAddr}>`,
        `To: <${toAddr}>`,
        `Subject: ${subj}`,
        `Date: ${new Date().toUTCString()}`,
        'MIME-Version: 1.0',
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        bodyB64+'.\r\n',
      ].join('\r\n');
      sock.write(msg);
      await waitCode(250);
      sock.write('QUIT\r\n');
      if(!done){done=true;sock.end();resolve({sent:true,from:fromAddr,to:toAddr});}
    })().catch(fail);
  });
}
function readGmailConfig(){
  try{
    const raw=JSON.parse(fs.readFileSync('/keys/gmail.json','utf8'));
    if(raw&&typeof raw.user==='string'&&typeof raw.appPassword==='string'&&raw.user.includes('@')&&raw.appPassword.length>=16)return raw;
  }catch{}
  return null;
}
function start(){
  const cfg=JSON.parse(fs.readFileSync('/keys/provider.json','utf8'));
  if(cfg.vps)Object.assign(caps,{WF01:12,WF03:10,WF06:4,WF07:4,WF08:4,WF09:4,WF10:1});
  else if(cfg.localWeb)Object.assign(caps,{WF01:12,WF03:10,WF06:5,WF07:5,WF08:5,WF09:5,WF10:5});
  const token=process.env.LAB_TOKEN;
  requireOk(token&&cfg.youtube);
  const log='/ledger/requests.jsonl';
  const history=fs.readFileSync(log,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
  const activeRows=()=>(cfg.vps||cfg.localWeb)?dailyRows(history):history;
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
      const generationConfig={responseMimeType:'application/json',maxOutputTokens:4096};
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
      const timeoutMs=workflow==='WF01'?30000:25000;
      const request=()=>fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
      let response;
      if(workflow==='WF01'){
        response=await request();
        // One bounded retry for a definite temporary YouTube rejection only.
        if(response.status===503&&!response.headers.has('retry-after')&&
          activeRows().filter(r=>r.workflow===workflow&&r.state==='RESERVED'&&(r.scope??cfg.channel)===details.scope).length<caps.WF01){
          save({...row,http:503,state:'RETRY_503'});
          await response.body?.cancel();
          await new Promise(resolve=>setTimeout(resolve,2000));
          requireOk(Date.now()<cfg.expires,'EXPIRED');
          reserve(activeRows(),workflow,key+':retry',false,details.scope,cfg.channel);
          save({...row,key:key+':retry',state:'RESERVED'});
          response=await request();
        }
      }else{
        // Up to 2 bounded automatic retries (3s, 6s) for transient Gemini 503/429/timeout in 24/7 mode.
        const backoffs=(cfg.localWeb||cfg.vps)?[3000,6000]:[];
        for(let attempt=0;;attempt++){
          try{
            response=await request();
            if(![429,503].includes(response.status)||attempt>=backoffs.length)break;
            const retryAfter=Number(response.headers.get('retry-after'));
            const waitMs=Number.isFinite(retryAfter)&&retryAfter>0&&retryAfter<=15?retryAfter*1000:backoffs[attempt];
            save({...row,http:response.status,state:'AUTO_RETRY_'+response.status});
            await response.body?.cancel();
            await new Promise(resolve=>setTimeout(resolve,waitMs));
            requireOk(Date.now()<cfg.expires,'EXPIRED');
          }catch(err){
            if(err.name!=='TimeoutError'||attempt>=backoffs.length)throw err;
            save({...row,http:0,state:'AUTO_RETRY_TIMEOUT'});
            await new Promise(resolve=>setTimeout(resolve,backoffs[attempt]));
            requireOk(Date.now()<cfg.expires,'EXPIRED');
          }
        }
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
    if(auth&&req.url==='/status'){
      const gmailCfg=readGmailConfig();
      return res.end(JSON.stringify({caps,rows:activeRows(),configured:{youtube:!!cfg.youtube,gemini:!!cfg.gemini||history.some(r=>r.model),gmail:!!gmailCfg},gmailUser:gmailCfg?.user??null}));
    }
    if(auth&&req.method==='POST'&&url.pathname==='/alert-email'){
      try{
        let raw='';req.setEncoding('utf8');
        for await(const chunk of req){raw+=chunk;requireOk(raw.length<200000)}
        const payload=JSON.parse(raw);
        const gmailCfg=readGmailConfig();
        if(!gmailCfg){
          res.statusCode=503;
          return res.end(JSON.stringify({sent:false,error:'GMAIL_NOT_CONFIGURED'}));
        }
        const to=String(payload.to||gmailCfg.to||gmailCfg.user).trim().toLowerCase();
        requireOk(/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(to),'INVALID_EMAIL');
        const alerts=Array.isArray(payload.alerts)?payload.alerts.slice(0,50):[];
        requireOk(alerts.length>0,'NO_ALERTS');
        const sentToday=dailyRows(history).filter(r=>r.workflow==='WF05_EMAIL'&&r.state==='SENT').length;
        requireOk(sentToday<30,'EMAIL_QUOTA_LOCKED');
        const testMode=payload.testMode===true;
        const subject=String(payload.subject||`${testMode?'[Thử nghiệm] ':''}[WF05] Phát hiện ${alerts.length} cảnh báo vượt ngưỡng đối thủ YouTube`).slice(0,200);
        const html=formatAlertEmailHtml({alerts,thresholds:payload.thresholds,testMode,executionId:payload.executionId});
        await sendGmailSmtp({user:gmailCfg.user,appPassword:gmailCfg.appPassword,to,subject,html});
        save({workflow:'WF05_EMAIL',executionId:payload.executionId?String(payload.executionId):'web',count:alerts.length,testMode,state:'SENT'});
        return res.end(JSON.stringify({sent:true,to,count:alerts.length}));
      }catch(e){
        const code=/^(INVALID_EMAIL|NO_ALERTS|EMAIL_QUOTA_LOCKED|SMTP_\w+)$/.test(e.message)?e.message:'EMAIL_FAILED';
        save({workflow:'WF05_EMAIL',state:code});
        res.statusCode=code==='EMAIL_QUOTA_LOCKED'?429:code==='INVALID_EMAIL'||code==='NO_ALERTS'?400:502;
        return res.end(JSON.stringify({sent:false,error:code}));
      }
    }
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
module.exports={dailyRows,aiEnabled,credentialKey,reserve,youtube,gemini,nativeRequest,sendGmailSmtp,formatAlertEmailHtml};
