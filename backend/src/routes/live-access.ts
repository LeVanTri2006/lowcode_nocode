import {measurements,strategySchedule,scheduleStatus,setSchedule,startScheduler} from '../services/wf03-schedule';
import {Router} from 'express';
import {prisma} from '../prisma/client';
import {getAllowedOrigins,hasTrustedOrigin} from '../auth/config';
import {requireRole} from '../auth/session';
import {serviceOnly} from './insights';
import {reportType} from '../services/vps-cycle';
import {vps,permits,channelScope,multiChannel} from '../services/live-v2';

export function liveAccess(){
  const r=Router();
  startScheduler();
  r.use((req,res,next)=>{
    if(req.path.startsWith('/auth/'))return next('router');
    if(!permits('raw'))return res.status(403).json({success:false,message:'Thiếu quyền lưu trữ hoặc pilot đã hết hạn.'});
    if(req.path.startsWith('/analytics-v2/internal/')){
      if(!permits('derived'))return res.sendStatus(403);
      return serviceOnly(req,res,err=>next(err||'router'));
    }
    // Service endpoints still enforce their own header credential.
    if(/^\/(collection-runs(\/|$)|ai-v2\/internal\/|analytics-v2\/monitoring\/run$)/.test(req.path))return next('router');
    requireRole('operator')(req,res,next);
  });
  r.get('/live/pdf/:id',async(req,res)=>{
    const id=Number(req.params.id);
    if(!vps()||!permits('derived')||!Number.isSafeInteger(id)||id<1||id>2147483647)return res.sendStatus(404);
    const row=await prisma.report.findFirst({where:{id,reportType}});
    if(!row)return res.sendStatus(404);
    res.set('Cache-Control','no-store').attachment('WF10-'+id+'.pdf').type('application/pdf').send(Buffer.from((row.reportData as {pdf:string}).pdf,'base64'));
  });
  r.get('/live/status',async(_req,res)=>{
    const runs=await prisma.collectionRun.findFirst({orderBy:{createdAt:'desc'},select:{status:true,stats:true}});
    const jobs=await prisma.aiTaskV2.findMany({select:{workflow:true,state:true,promptVersion:true,key:true}});
    const manual=[];
    const reviewStates=['INVALID','INSUFFICIENT','MANUAL_REVIEWED','FAILED','TIMEOUT','429','503','INTERRUPTED'];
    if(permits('ai')&&jobs.some(j=>j.workflow==='WF03'&&reviewStates.includes(j.state))){
      const {prepareLabels,taskKey}=await import('../services/ai-v2');
      const videos=await prisma.socialContent.findMany({where:{platform:'youtube',competitor:channelScope(),aiAnalysis:null}});
      for(const v of videos){
        if(!v.title.trim())continue;
        const key=taskKey(prepareLabels(v,process.env.WF03_V2_MODEL!));
        const job=jobs.find(j=>j.workflow==='WF03'&&j.key===key);
        if(job&&reviewStates.includes(job.state))
          {
          const saved=job.state==='MANUAL_REVIEWED'?await prisma.aiTaskV2.findUnique({where:{key},select:{result:true}}):null;
          manual.push({key,competitorId:v.competitorId,id:v.id,title:v.title,state:job.state,topic:(saved?.result as {topic?:string}|null)?.topic,group:v.comparisonGroup});
        }
      }
    }
    const channels=await prisma.competitor.findMany({where:channelScope(),select:{id:true,channelId:true,name:true},orderBy:{id:'asc'}});
    const metrics=await prisma.socialContent.findMany({select:{competitorId:true,_count:{select:{socialMetrics:true}},nextMetricAt:true}});
    const usage=await fetch('http://gateway:8080/status',{headers:{'x-workflow-token':process.env.COLLECTION_SERVICE_TOKEN!},
      signal:AbortSignal.timeout(2000)}).then(x=>x.ok?x.json():null).catch(()=>null);
    const server=vps()?{
      reports:await prisma.report.findMany({where:{reportType},select:{id:true,title:true},orderBy:{id:'desc'},take:7}),
      alerts:await prisma.analyticsAlertV2.count({where:{severity:'high',createdAt:{gte:new Date(Date.now()-86400000)}}}),
      dispatches:await prisma.workflowLog.findMany({where:{workflowName:{in:['VPS_WF06','VPS_WF10']}},orderBy:{id:'desc'},take:5,select:{workflowName:true,status:true,startedAt:true}})
    }:null;
    res.json({success:true,data:{server,measurementSchedule:multiChannel()?await scheduleStatus(measurements):null,schedule:multiChannel()?await scheduleStatus():null,strategySchedule:multiChannel()&&!vps()?await scheduleStatus(strategySchedule):null,channel:process.env.LIVE_CHANNEL,localWeb:multiChannel(),derived:permits('derived'),ai:permits('ai'),runs,jobs,manual,metrics,usage,channels}});
  });
  r.use(async(req,res,next)=>{
    const reject=(message:string)=>res.status(403).json({success:false,message});
    if(req.method==='GET'){
      if(/^\/(competitors|social-contents|social-metrics|ai-analyses|analytics-v2|ai-v2)(\/|$)/.test(req.path))return next();
      return reject('Chỉ mở API V2.');
    }
    if((req.method!=='POST'&&!(req.method==='PUT'&&req.path==='/analytics-v2/alert-email'))||!hasTrustedOrigin(req.get('origin'),getAllowedOrigins()))return reject('Yêu cầu không hợp lệ.');
    if(req.path==='/live/measurements'){
      if(!multiChannel()||typeof req.body?.enabled!=='boolean'||(req.body.enabled&&!permits('derived')))return reject('Không thể bật lịch đo.');
      return res.json({success:true,data:await setSchedule(req.body.enabled,measurements)});
    }
    if(req.path==='/live/schedule'){
      if(!multiChannel()||typeof req.body?.enabled!=='boolean'||(req.body.enabled&&!permits('ai')))return reject('Không thể bật lịch WF03.');
      return res.json({success:true,data:await setSchedule(req.body.enabled)});
    }
    if(req.path==='/live/strategy-schedule'){
      if(!multiChannel()||vps()||typeof req.body?.enabled!=='boolean'||(req.body.enabled&&!permits('ai')))return reject('Không thể bật lịch WF06–WF10.');
      return res.json({success:true,data:await setSchedule(req.body.enabled,strategySchedule)});
    }
    if(req.path==='/competitors'){
      // Saving a competitor does not authorize collection for that channel.
      const {channel_id:id,platform,url,name}=req.body??{};
      const invalid=(message:string)=>res.status(400).json({success:false,message});
      if(platform!=='youtube'||typeof id!=='string'||!/^UC[\w-]{22}$/.test(id)||
        typeof name!=='string'||!name.trim()||typeof url!=='string')
        return invalid('Nhập tên đối thủ, đường dẫn YouTube và mã kênh UC gồm 24 ký tự.');
      let link:URL;
      try{link=new URL(url)}catch{return invalid('Đường dẫn YouTube không hợp lệ.')}
      if(!['https:','http:'].includes(link.protocol)||link.username||link.password||link.port||
        !['youtube.com','www.youtube.com','m.youtube.com'].includes(link.hostname))
        return invalid('Đường dẫn phải thuộc youtube.com.');
      const path=link.pathname.replace(/\/$/,'');
      if(path!=='/channel/'+id&&!/^\/@[^/]+$/.test(path))
        return invalid('Đường dẫn phải có dạng /@tên_kênh hoặc /channel/ trùng với mã kênh đã nhập.');
      req.body={name:name.trim(),platform,channel_id:id,url:'https://www.youtube.com/channel/'+id};
      return next();
    }
    if(req.path==='/workflows/wf01/run'){
      const id=req.body?.competitorId;
      const all=multiChannel()&&id===0;
      if(!Number.isSafeInteger(id)||id<0||!await prisma.competitor.findFirst({where:{id:all?undefined:id,...channelScope()}}))
        return reject('Sai kênh pilot.');
      if(await prisma.collectionRun.count({where:{status:'RUNNING'}}))return reject('Đang thu thập. Kiểm tra WF01 trong Executions.');
      const videos=await prisma.socialContent.findMany({where:{competitorId:all?undefined:id},select:{nextMetricAt:true,competitorId:true}});
      const fresh=all&&await prisma.competitor.count({where:channelScope()})>new Set(videos.map(v=>v.competitorId)).size;
      if(!fresh&&videos.length&&videos.every(v=>v.nextMetricAt&&v.nextMetricAt>new Date()))return reject('Chưa đến hạn đo tiếp theo.');
      req.body={competitorId:id,mode:'refresh',limit:5};
      return next();
    }
    const channel=req.body?.channel;
    if(channel!==undefined&&(!Number.isSafeInteger(channel)||channel<1||
      !await prisma.competitor.findFirst({where:{id:channel,...channelScope()}})))return reject('Kênh không hợp lệ.');
    if(!permits('derived'))return reject('Đang khóa chỉ số dẫn xuất.');
    if(/^\/workflows\/wf0[45]\/run$/.test(req.path)||req.path==='/analytics-v2/alert-email'||req.path==='/analytics-v2/alert-email/test')return next();
    if(!permits('ai'))return reject('Chưa xác nhận quyền chuyển dữ liệu sang Gemini.');
    if(/^\/(ai-v2\/review\/\d+|workflows\/wf(03|06)\/run)$/.test(req.path))return next();
    return reject('WF07–WF10 chạy theo chuỗi từ WF06. API cũ đã khóa.');
  });
  return r;
}
