import {prisma} from '../prisma/client';
import {strategy} from './vps-cycle';
import {vps,multiChannel,permits,channelScope} from './live-v2';
import {pendingLabels} from '../routes/ai-v2';
import {liveSnapshot} from './insights';
import {stagePrompt,taskKey} from './ai-v2';
import {dispatchN8nWebhook,validateN8nWebhookConfig} from './n8nWebhook';

import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const labels='LIVE_V2_WF03_SCHEDULE';
export const measurements='LIVE_V2_METRICS_SCHEDULE';
export const strategySchedule='LIVE_V2_STRATEGY_SCHEDULE';
const interval=(workflowName:string)=>(workflowName===strategySchedule?6:3)*60*60_000;
const due=(row:{workflowName:string;status:string;startedAt:Date;finishedAt:Date|null})=>new Date((row.workflowName!==labels&&row.finishedAt?row.finishedAt:row.startedAt).getTime()+(row.status==='ON'?0:interval(row.workflowName)));
const latest=(workflowName:string)=>prisma.workflowLog.findFirst({where:{workflowName},orderBy:{id:'desc'}});
export async function scheduleStatus(workflowName=labels){
  const row=await latest(workflowName);
  return {enabled:!!row&&row.status!=='OFF',status:row?.status??'OFF',next:row&&row.status!=='OFF'?due(row):null};
}
export async function setSchedule(enabled:boolean,workflowName=labels){
  await prisma.workflowLog.create({data:{workflowName,status:enabled?'ON':'OFF',startedAt:new Date()}});
  return scheduleStatus(workflowName);
}
async function measure(rowId:number){
  const active=async()=>permits('derived')&&(await latest(measurements))?.id===rowId;
  const channels=await prisma.competitor.findMany({where:channelScope(),orderBy:{id:'asc'}});
  const res=await fetch('http://gateway:8080/status',{headers:{'x-workflow-token':process.env.COLLECTION_SERVICE_TOKEN!},signal:AbortSignal.timeout(3000)});
  if(!res.ok)throw Error();
  const ledger=await res.json();
  let sent=false,limited=false;
  for(const c of channels){
    const videos=await prisma.socialContent.findMany({where:{competitorId:c.id},select:{nextMetricAt:true}});
    if((videos.length||!vps())&&!videos.some(v=>!v.nextMetricAt||v.nextMetricAt<=new Date()))continue;
    const used=ledger.rows.filter((r:{workflow:string;scope?:string;state:string})=>r.workflow==='WF01'&&r.state==='RESERVED'&&(r.scope??process.env.LIVE_CHANNEL)===c.channelId).length;
    if(used+(videos.length?1:3)>ledger.caps.WF01){limited=true;continue}
    if(!await active()||await prisma.collectionRun.count({where:{status:'RUNNING'}}))return 'BUSY';
    const batchId=randomUUID();
    const hook=validateN8nWebhookConfig('WF01',process.env.N8N_WF01_WEBHOOK_URL,process.env.N8N_WF01_WEBHOOK_TOKEN);
    await dispatchN8nWebhook('WF01',hook.url.toString(),hook.token,{body:{batchId,competitorId:c.id,mode:'refresh',limit:5}});
    let done=false;
    for(let i=0;i<60;i++){
      await delay(2000);
      const run=await prisma.collectionRun.findUnique({where:{id:batchId},select:{status:true}});
      if(!run||run.status==='RUNNING')continue;
      done=run.status==='COMPLETED'||run.status==='PARTIAL';
      break;
    }
    if(!done)return 'ERROR';
    for(const code of ['WF04','WF05'] as const){
      if(!await active())return 'OFF';
      const config=validateN8nWebhookConfig(code,process.env['N8N_'+code+'_WEBHOOK_URL'],process.env['N8N_'+code+'_WEBHOOK_TOKEN']);
      await dispatchN8nWebhook(code,config.url.toString(),config.token,{body:{channel:c.id}});
    }
    sent=true;
  }
  return limited?(sent?'PARTIAL':'QUOTA'):sent?'SENT':'NOT_DUE';
}
async function runStrategy6h(rowId:number){
  if(!permits('ai')||(await latest(strategySchedule))?.id!==rowId)return 'OFF';
  if(await prisma.collectionRun.count({where:{status:'RUNNING'}}))return 'BUSY';
  if(await prisma.aiTaskV2.count({where:{workflow:{in:['WF03','WF06','WF07','WF08','WF09','WF10']},state:'PROCESSING',leaseUntil:{gt:new Date()}}}))return 'BUSY';
  const snap=await liveSnapshot(prisma,7);
  if(!snap.facts.length)return 'IDLE';
  if(process.env.WF10_V2_MODEL){
    const done=await prisma.aiTaskV2.findUnique({where:{key:taskKey(stagePrompt(snap,10,process.env.WF10_V2_MODEL))}});
    if(done?.state==='READY')return 'IDLE';
  }
  const response=await fetch('http://gateway:8080/status',{headers:{'x-workflow-token':process.env.COLLECTION_SERVICE_TOKEN!},signal:AbortSignal.timeout(3000)});
  if(!response.ok)throw Error();
  const ledger=await response.json();
  const ids=[...new Set(snap.rows.map(r=>r.scope.channel))].sort((a,b)=>a-b);
  const scope=ids.length>1?'all-'+ids.join('-'):'all';
  const used=ledger.rows.filter((r:{workflow:string;state:string;retry?:boolean;scope?:string})=>
    r.workflow==='WF06'&&r.state==='RESERVED'&&!r.retry&&(r.scope??'all')===scope).length;
  if(used>=ledger.caps.WF06)return 'QUOTA';
  const config=validateN8nWebhookConfig('WF06',process.env.N8N_WF06_WEBHOOK_URL,process.env.N8N_WF06_WEBHOOK_TOKEN);
  await dispatchN8nWebhook('WF06',config.url.toString(),config.token,{body:{days:7}});
  return 'SENT';
}
const busy=new Set<string>();
async function tick(workflowName:string){
  if(busy.has(workflowName)||!multiChannel())return;
  if(workflowName===measurements?(!permits('derived')||process.env.WF01_V2_ENABLED!=='true'):workflowName===strategySchedule?(!permits('ai')||!process.env.N8N_WF06_WEBHOOK_URL):(!permits('ai')||process.env.WF03_V2_ENABLED!=='true'))return;
  busy.add(workflowName);
  try{
    if(vps()&&workflowName!==strategySchedule&&!await latest(workflowName))await setSchedule(true,workflowName);
    const row=await latest(workflowName);
    if(!row||row.status==='OFF'||due(row)>new Date())return;
    const claimed=await prisma.workflowLog.updateMany({where:{id:row.id,status:row.status,startedAt:row.startedAt},
      data:{status:'CHECKING',startedAt:new Date(),finishedAt:null}});
    if(!claimed.count)return;
    let status='IDLE';
    try{
      if(workflowName===measurements)status=await measure(row.id);
      else if(workflowName===strategySchedule)status=await runStrategy6h(row.id);
      else {
        const config=validateN8nWebhookConfig('WF03',process.env.N8N_WF03_V2_WEBHOOK_URL,process.env.N8N_WF03_V2_WEBHOOK_TOKEN);
        const response=await fetch('http://gateway:8080/status',{headers:{'x-workflow-token':process.env.COLLECTION_SERVICE_TOKEN!},signal:AbortSignal.timeout(3000)});
        if(!response.ok)throw Error();
        const ledger=await response.json();
        const channels=await prisma.competitor.findMany({where:channelScope(),orderBy:{id:'asc'}});
        for(const c of channels){
          if(await prisma.aiTaskV2.count({where:{workflow:'WF03',leaseToken:{startsWith:'queued:'},leaseUntil:{gt:new Date()}}}))break;
          const pending=await pendingLabels(prisma,c.id);
          if(!pending.length)continue;
          const used=ledger.rows.filter((r:{workflow:string;state:string;retry:boolean;scope?:string})=>
            r.workflow==='WF03'&&r.state==='RESERVED'&&!r.retry&&(r.scope??process.env.LIVE_CHANNEL)===c.channelId).length;
          if(used+pending.length>ledger.caps.WF03){status='QUOTA';continue}
          if(!permits('ai')||(await latest(workflowName))?.id!==row.id)return;
          await dispatchN8nWebhook('WF03',config.url.toString(),config.token,{body:{channel:c.id}});
          status='SENT';
        }
      }
    }catch{status='ERROR'}
    await prisma.workflowLog.update({where:{id:row.id},data:{status,finishedAt:new Date()}});
  }finally{busy.delete(workflowName)}
}
let running=false;
async function cycle(){
  if(running||!permits('ai'))return;
  running=true;
  try{
    if(!await prisma.competitor.count({where:channelScope()}))return;
    // A dead worker must not block every subsequent channel forever.
    await prisma.collectionRun.updateMany({where:{status:'RUNNING',updatedAt:{lt:new Date(Date.now()-15*60000)}},data:{status:'INTERRUPTED'}});
    await tick(measurements);
    await tick(labels);
    await strategy();
  }finally{running=false}
}
export function startScheduler(){
  if(vps()){
    setInterval(()=>cycle().catch(()=>console.warn('VPS cycle failed')),30000).unref();
    return;
  }
  if(multiChannel())setInterval(()=>Promise.all([tick(labels),tick(measurements),tick(strategySchedule)]).catch(()=>console.warn('LIVE schedule check failed')),30000).unref();
}
