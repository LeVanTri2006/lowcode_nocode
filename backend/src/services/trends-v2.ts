import { createHash } from 'node:crypto';
import { monitorVideo, observed, performanceRows, type AnalyticsVideo } from './analytics-v2';

export type TopicVideo = AnalyticsVideo & { manualTopic?:string; aiGroup?:string; aiAnalysis?: {id:number;topic:string} | null };
const day = 86400000;
const iso = (ms:number) => new Date(ms).toISOString();
const hash = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const median = (xs:number[]) => {
  xs.sort((a,b)=>a-b);
  return (xs[Math.floor((xs.length-1)/2)]+xs[Math.floor(xs.length/2)])/2;
};
export function trendReport(input:TopicVideo[], days:7|14, end:number, channel:number|undefined,
  confirmed:Record<string,string>, synthetic:boolean, allowed:boolean, pilot=false, quick=false) {
  quick=quick&&pilot&&!synthetic&&allowed;
  if(quick){
    const now=Date.now();
    input=input.filter(v=>v.platform==='youtube'&&(!channel||v.competitorId===channel))
      .map(v=>({...v,socialMetrics:v.socialMetrics.filter(m=>+new Date(m.capturedAt)>=+new Date(v.publishedAt)&&+new Date(m.capturedAt)<=now)}))
      .filter(v=>v.socialMetrics.length);
    // Anchor the revision to stored measurements, including across midnight.
    end=input.reduce((t,v)=>v.socialMetrics.reduce((a,m)=>Math.max(a,+new Date(m.capturedAt)),t),0);
  }
  const start=end-days*day, prior=start-days*day;
  const period=quick?{mode:'quick',asOf:end?iso(end):null}:{previousStart:iso(prior),start:iso(start),endExclusive:iso(end),days};
  const source=synthetic?'synthetic':'youtube';
  const context={source,derivedMetricsAllowed:allowed,derivedLabel:'Chỉ số do ứng dụng tính',period};
  if (!allowed) return {...context,rows:[],channels:[],reason:'POLICY_NOT_CONFIRMED'};
  const videos=[...new Map(input.filter(v=>v.platform==='youtube').map(v=>[v.id,v])).values()].sort((a,b)=>a.id-b.id);
  const channels=[...new Map(videos.map(v=>[v.competitorId,v.competitor?.name ?? String(v.competitorId)])).entries()];
  const scoped=videos.filter(v=>{
    const t=+new Date(v.publishedAt);
    return (!channel||v.competitorId===channel)&&(quick||(t>=prior&&t<end));
  });
  const perf=new Map(performanceRows(scoped.map(v=>({...v,socialMetrics:v.socialMetrics.filter(m=>+new Date(m.capturedAt)<=end+2*day)}))).map(r=>[r.id,r.derived]));
  const groups=new Map<string,typeof evidence>();
  const evidence=scoped.map(v=>{
    const label=v.aiAnalysis;
    const topic=!label&&v.manualTopic?v.manualTopic:label && confirmed[label.id]===label.topic && !/^(unknown|n\/a|chưa phân loại|không rõ|null)$/i.test(label.topic.trim()) ? label.topic.trim() || null : null;
    const group=quick&&v.aiGroup?v.aiGroup:['manual','owner_confirmed'].includes(v.comparisonGroupSource??'') ? v.comparisonGroup?.trim()?v.comparisonGroup:null : null;
    const published=+new Date(v.publishedAt);
    const point=(age:number)=>{
      const ms=published+age*3600000;
      const matches=v.socialMetrics.filter(m=>+new Date(m.capturedAt)===ms);
      if(matches.length!==1 || observed(matches[0],'views')===null)return null;
      return {metricId:matches[0].id,capturedAt:iso(ms),views:matches[0].views!};
    };
    const first=point(24),last=point(48);
    const pair=first&&last&&last.views>=first.views ? [first,last] : null;
    const p=perf.get(v.id)!;
    const outlier=p.multiplier!==null&&p.multiplier>=2 ? {multiplier:p.multiplier,metricId:p.targetMetricId,capturedAt:p.targetCapturedAt,views:p.targetViews,checkpointHours:p.checkpointHours,median:p.median,samples:p.samples} : null;
    const signal=pair ? monitorVideo({...v,socialMetrics:v.socialMetrics.filter(m=>pair.some(x=>x.metricId===m.id))}).alerts.find(a=>a.signal==='views_growth')?.signal??null : null;
    const signals=quick?monitorVideo(v).signals:null;
    const latest=signals?{capturedAt:signals.views.to,metricId:signals.views.latestId,views:signals.views.after,
      likes:signals.likes.after,comments:signals.comments.after,delta:signals.views.delta,hours:signals.views.hours}:null;
    return {...(quick&&v.aiGroup?{topicSource:'gemini'}:{}),...(latest?{latest}:{}),id:v.id,title:v.title,url:v.url,topic,labelId:topic&&label?label.id:null,...(topic&&!label?{topicSource:"manual"}:{}),group,channel:v.competitorId,channelName:v.competitor?.name,
      publishedAt:iso(published),current:quick||published>=start,observations:[first,last].filter(p=>p!==null),pair,outlier,signal};
  });
  for(const v of evidence){
    const key=JSON.stringify([v.channel,v.topic,v.group]);
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(v);
  }
  const rows=[...groups.values()].map(items=>{
    const {topic,group,channel,channelName}=items[0];
    const scope={channel,channelName,group,channelCount:1};
    const cohort=(current:boolean)=>{
      const all=items.filter(i=>i.current===current);
      const valid=all.filter(i=>i.pair);
      const coverage=all.length?valid.length/all.length:null;
      const sufficient=!!topic && !!group && valid.length>=3 && coverage!==null && coverage>=0.8;
      return {total:all.length,count:valid.length,coverage,median:sufficient?median(valid.map(i=>i.pair![1].views-i.pair![0].views)):null};
    };
    const previous=cohort(false),current=cohort(true);
    const reason=!topic?'UNCLASSIFIED':!group?'UNCONFIRMED_GROUP':previous.median===null||current.median===null?'INSUFFICIENT_SAMPLE':previous.median===0?'ZERO_BASELINE':null;
    const growth=reason?null:(current.median!-previous.median!)/previous.median!*100;
    const highlighted=!quick&&!!topic&&!!group&&items.some(i=>i.current&&(i.outlier||i.signal));
    const status=growth===null?'insufficient':growth>=20?'rising':growth<=-20?'falling':'below_threshold';
    const sampleIds=items.filter(i=>i.pair).map(i=>i.id);
    const descriptive=(!quick||items.some(i=>i.latest?.views!=null))&&pilot&&!synthetic&&!!topic&&!!group&&growth===null&&!highlighted;
    const data={...(descriptive?{descriptive:true}:{}),schemaVersion:1,topic,scope,period,status,reason,highlighted,previous,current,growth,sampleIds,sampleSize:sampleIds.length,
      source,derivedMetricsAllowed:allowed,videos:items};
    return {...data,findingId:descriptive||highlighted||growth!==null?hash(data):null};
  });
  rows.sort((a,b)=>Number(b.highlighted)-Number(a.highlighted)||(b.growth??-Infinity)-(a.growth??-Infinity));
  return {...context,channels,rows,reason:rows.length?null:'EMPTY_PERIOD'};
}
export type TrendReport=ReturnType<typeof trendReport>;
