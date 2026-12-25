import type { AnalyticsContext } from './analyticsV2Api';
type Cohort = { total:number; count:number; coverage:number|null; median:number|null };
type Point = {metricId:number;capturedAt:string;views:number};
export type TrendReport = AnalyticsContext & {
  period:{mode?:string;asOf?:string|null;previousStart:string;start:string;endExclusive:string;days:number};
  channels:[number,string][];
  rows:{
    findingId:string|null;topic:string|null;highlighted:boolean;reason:string|null;status:string;
    sampleSize:number;scope:{channelCount:number;channel:number;channelName:string;group:string|null};
    current:Cohort;previous:Cohort;growth:number|null;
    videos:{topicSource?:string;latest?:{views:number|null;likes:number|null;comments:number|null;capturedAt:string;delta:number|null;hours:number|null};id:number;title:string;url:string;current:boolean;publishedAt:string;signal:string|null;
      observations:Point[];pair:Point[]|null;outlier:{multiplier:number;metricId:number;median:number;samples:Point[]}|null}[];
  }[];
};
