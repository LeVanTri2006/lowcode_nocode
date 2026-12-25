import type {PrismaClient} from '@prisma/client';
import {trendReport} from './trends-v2';

export const live = () => process.env.V2_LIVE === 'true';
export const vps=()=>live()&&process.env.V2_VPS==='true';
export const multiChannel=()=>vps()||(live()&&process.env.LIVE_LOCAL_WEB==='true');
export const channelScope=()=>({platform:'youtube',...(multiChannel()?{}:{channelId:process.env.LIVE_CHANNEL})});
export function permits(action:'raw'|'derived'|'ai'){
  const e=process.env;
  if(!live() || e.ANALYTICS_V2_DEMO==='true' || !/^UC[\w-]{22}$/.test(e.LIVE_CHANNEL??'') ||
    !(Number(e.LIVE_EXPIRES)>Date.now()) || e.YOUTUBE_RETENTION_APPROVED!=='true')return false;
  if(action==='raw'||(!vps()&&e.LIVE_LOCAL_WEB==='true'))return true;
  return e.YOUTUBE_DERIVED_METRICS_APPROVED==='true' && (action!=='ai'||e.LIVE_GEMINI_APPROVED==='true');
}

// Rebuild the same UTC window for the UI, stage claims and callbacks.
// Never accept a topic from the provider or an earlier content revision as confirmation.
export async function liveReport(db:PrismaClient,days:7|14,channel?:number,history=false){
  if(!permits('derived'))throw Error('Source locked');
  const pilot=multiChannel();
  const quick=pilot&&!history&&days===7;
  // Include today's publications for a descriptive pilot. Never project future counters.
  const end=(Math.floor(Date.now()/86400000)+(pilot?1:-2))*86400000;
  const videos=await db.socialContent.findMany({
    where:{platform:'youtube',competitor:channelScope(),
      publishedAt:{...(quick?{}:{gte:new Date(end-2*days*86400000)}),lt:new Date(Math.min(Date.now(),end))}},
    orderBy:{id:'asc'},include:{competitor:{select:{name:true}},aiAnalysis:{select:{id:true,topic:true}},socialMetrics:{orderBy:{id:'asc'}}}
  });
  const reviews=await db.topicReview.findMany({where:{analysisId:{in:videos.flatMap(v=>v.aiAnalysis?[v.aiAnalysis.id]:[])}},orderBy:{id:'asc'}});
  const latest=new Map(reviews.map(r=>[r.analysisId,r]));
  const labels:Record<string,string>={};
  const {prepareLabels,taskKey,validateLabels}=await import('./ai-v2');
  for(const video of videos){
    const a=video.aiAnalysis;
    if(!a){
      if(!video.title.trim()||video.comparisonGroupSource!=='manual')continue;
      const task=await db.aiTaskV2.findUnique({where:{key:taskKey(prepareLabels(video,process.env.WF03_V2_MODEL!))}});
      const review=task?.result as {source?:string;topic?:string;group?:string}|null;
      if(task?.state==='MANUAL_REVIEWED'&&review?.source==='manual'&&review.group===video.comparisonGroup&&review.topic)
        Object.assign(video,{manualTopic:review.topic});
      continue;
    }
    const r=latest.get(a.id);
    if(!video.title.trim())continue;
    const key=taskKey(prepareLabels(video,process.env.WF03_V2_MODEL!));
    if(r?.taskKey===key){labels[a.id]=a.topic=r.topic;continue}
    if(!quick||!permits('ai'))continue;
    const task=await db.aiTaskV2.findUnique({where:{key}});
    if(task?.state!=='READY'||task.analysisId!==a.id||task.workflow!=='WF03')continue;
    try{
      const proposal=validateLabels(task.result);
      labels[a.id]=a.topic=proposal.topic;
      Object.assign(video,{aiGroup:proposal.content_type});
    }catch{continue}
  }
  return trendReport(videos,days,end,channel,labels,false,true,pilot&&!history,quick);
}
