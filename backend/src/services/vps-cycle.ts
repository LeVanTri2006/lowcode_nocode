import {prisma} from '../prisma/client';
import {liveSnapshot} from './insights';
import {stagePrompt,taskKey,validateNarrative} from './ai-v2';
import {dispatchN8nWebhook} from './n8nWebhook';
import {permits,vps} from './live-v2';

export const reportType='V2_DAILY_PDF';
const hour=3600000;
export function windows(now:number){
  const day=Math.floor((now+7*hour)/(24*hour))*24*hour-7*hour;
  const slot=day+0.5*hour+Math.floor((now-day-0.5*hour)/(6*hour))*6*hour;
  return {day:new Date(day),slot:new Date(slot),report:now>=day+7*hour};
}
const esc=(x:string)=>x.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
type Snapshot=Awaited<ReturnType<typeof liveSnapshot>>;
export function htmlReport(data:Snapshot,date:string,entries:{factId:string;text:string}[]){
  const channel=(id:string)=>data.facts.find(f=>f.factId===id)?.scope.channelName??'';
  const section=(name:string,lines:string[])=>'<h2>'+name+'</h2>'+lines.map(l=>'<p>'+esc(l)+'</p>').join('');
  return '<!DOCTYPE html><html lang="vi"><meta charset="utf-8"><style>body{font:14px/1.6 sans-serif;color:#162947}h1,h2{color:#194eb9;break-after:avoid}p{break-inside:avoid;border-bottom:1px solid #dee5ee;padding:8px;overflow-wrap:anywhere}</style>'+
    '<h1>Báo cáo YouTube · '+esc(date)+'</h1>Phân tích nhanh · Số đo gần nhất '+(data.period.asOf?new Date(data.period.asOf).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—')+
    ' · Nguồn '+data.key.slice(0,12)+section('Quan sát',data.facts.map(f=>f.scope.channelName+' · '+f.observation))+
    section('Cơ hội',data.opportunities.map(o=>channel(o.factId)+' · '+o.title))+
    section('Rủi ro',data.risks.map(r=>channel(r.factId)+' · '+r.impact))+
    section('Kế hoạch',data.tasks.map(t=>channel(t.factId)+' · '+t.action+' · '+t.due))+
    section('WF10 · Gemini',entries.map(e=>channel(e.factId)+' · '+e.text))+'</html>';
}
export async function pdf(html:string){
  const browser=await require('playwright').chromium.launch({headless:true});
  try{
    const page=await browser.newPage({javaScriptEnabled:false,offline:true});
    await page.setContent(html);
    return await page.pdf({format:'A4',margin:{top:'18mm',bottom:'18mm',left:'15mm',right:'15mm'}});
  }finally{await browser.close()}
}
async function send(code:'WF06'|'WF10',body:object){
  if(!permits('ai'))throw Error('Expired');
  await dispatchN8nWebhook(code,process.env['N8N_'+code+'_WEBHOOK_URL'],process.env['N8N_'+code+'_WEBHOOK_TOKEN'],{body});
}
// Record each outbound dispatch before sending. Do not replay an uncertain provider call.
async function once(name:string,start:Date,call:()=>Promise<void>){
  const existing=await prisma.workflowLog.findFirst({where:{workflowName:name,startedAt:{gte:start}}});
  if(existing)return;
  const log=await prisma.workflowLog.create({data:{workflowName:name,status:'DISPATCHING',startedAt:new Date()}});
  try{
    await call();
    await prisma.workflowLog.update({where:{id:log.id},data:{status:'SENT',finishedAt:new Date()}});
  }catch{
    await prisma.workflowLog.update({where:{id:log.id},data:{status:'ERROR',finishedAt:new Date()}});
  }
}
export async function strategy(){
  if(!vps()||!permits('ai'))return;
  const {day,slot,report}=windows(Date.now());
  if(slot<day)return;
  const name='VPS_WF06';
  const done=await prisma.workflowLog.findFirst({where:{workflowName:name,startedAt:{gte:slot}}});
  if(!done){
    if(await prisma.aiTaskV2.count({where:{workflow:'WF03',state:'PROCESSING',leaseUntil:{gt:new Date()}}}))return;
    const current=await liveSnapshot(prisma);
    if(current.facts.length)await once(name,slot,()=>send('WF06',{days:7}));
  }
  if(!report||await prisma.report.findFirst({where:{reportType,generatedAt:{gte:day}},select:{id:true}}))return;
  const plans=await prisma.aiTaskV2.findMany({where:{workflow:'WF09',state:'READY',updatedAt:{gte:day}},orderBy:{updatedAt:'desc'}});
  const plan=plans.find(p=>(p.input as {channel?:number}).channel===undefined);
  if(!plan)return;
  const saved=await prisma.insightSnapshot.findUnique({where:{key:plan.evidenceKey}});
  if(!saved)return;
  const data=saved.payload as unknown as Snapshot;
  if(data.config.channel!=='all'||data.source!=='youtube'||data.key!==saved.key)return;
  const job=stagePrompt(data,10,process.env.WF10_V2_MODEL!);
  const row=await prisma.aiTaskV2.findUnique({where:{key:taskKey(job)}});
  if(!row){
    await once('VPS_WF10',day,()=>send('WF10',{key:data.key,stage:9}));
    return;
  }
  if(row.state!=='READY')return;
  const entries=validateNarrative(row.result,job).entries;
  const date=day.toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
  const bytes=await pdf(htmlReport(data,date,entries));
  if(permits('ai'))await prisma.report.create({data:{reportType,title:'Báo cáo '+date,executiveSummary:data.key,
    period:JSON.parse(JSON.stringify(data.period)),reportData:{pdf:bytes.toString('base64')}}});
}
