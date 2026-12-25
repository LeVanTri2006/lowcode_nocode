import {live,liveReport,permits} from '../services/live-v2';
import { trendReport } from '../services/trends-v2';
import { demoEnd, topicDemo } from '../services/trends-demo';
import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../prisma/client';
import { defaultThresholds, monitorVideo, performanceRows, type AlertThresholds } from '../services/analytics-v2';
import { insightRoutes } from './insights';
import type { Stub } from '../services/insights';

function thresholdsFrom(input: unknown): AlertThresholds {
  if (input !== undefined && (typeof input !== 'object' || input === null || Array.isArray(input))) throw new Error('Invalid thresholds');
  const source = input as Record<string, unknown> | undefined;
  const result = { ...defaultThresholds };
  for (const name of Object.keys(result) as (keyof AlertThresholds)[]) {
    const value = source?.[name] ?? (process.env[`MONITOR_V2_${name.toUpperCase()}`] === undefined ? result[name] : Number(process.env[`MONITOR_V2_${name.toUpperCase()}`]));
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1000000 || (name === 'accelerationRatio' && value <= 1)) throw new Error('Invalid thresholds');
    result[name] = value;
  }
  return result;
}
export function createAnalyticsV2Router(database: PrismaClient = prisma, stub?:Stub) {
  const router = Router();
  router.use(insightRoutes(database,stub));
  const demo = () => process.env.ANALYTICS_V2_DEMO === 'true';
  const allowed = () => live()?permits('derived'):demo() || (process.env.YOUTUBE_DERIVED_METRICS_APPROVED === 'true' && process.env.YOUTUBE_RETENTION_APPROVED === 'true');
  const context = () => ({ source: demo() ? 'synthetic' : 'youtube', derivedMetricsAllowed: allowed(), derivedLabel: 'Chỉ số do hệ thống tính, không phải số liệu chính thức của YouTube' });
  const load = async (scope?:unknown) => demo() ? topicDemo().videos : database.socialContent.findMany({ where:live()&&scope?{competitorId:Number(scope)}:undefined,include: { competitor: { select: { name: true } }, socialMetrics: { orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }] } }, orderBy: { id: 'asc' } });
  router.get(['/trends','/internal/trends'], async (req,res,next) => {
    const { days='7', channel }=req.query;
    if ((days!=='7' && days!=='14') || (channel!==undefined && (typeof channel!=='string'||!/^[1-9]\d*$/.test(channel)||!Number.isSafeInteger(Number(channel))))) {
      return res.status(400).json({success:false,message:'Kỳ hoặc kênh không hợp lệ'});
    }
    try {
      if(live()&&allowed())return res.json({success:true,data:await liveReport(database,days==='7'?7:14,channel?Number(channel):undefined,req.query.mode==='history')});
      const fixture=demo()?topicDemo():null;
      const end=fixture?demoEnd:Math.floor(Date.now()/86400000)*86400000-2*86400000;
      const videos=fixture?.videos ?? (allowed()?await database.socialContent.findMany({
        where:{platform:'youtube',publishedAt:{gte:new Date(end-2*Number(days)*86400000),lt:new Date(end)}},
        include:{competitor:{select:{name:true}},aiAnalysis:{select:{id:true,topic:true}},socialMetrics:true}
      }):[]);
      const labels=fixture?.confirmed ?? (allowed()?JSON.parse(process.env.WF06_CONFIRMED_TOPICS || '{}'):{});
      if (!fixture && allowed() && process.env.AI_V2_LAB_ENABLED === 'true') {
        const ids = videos.flatMap(v => v.aiAnalysis ? [v.aiAnalysis.id] : []);
        const reviews = await database.topicReview.findMany({where:{analysisId:{in:ids}},orderBy:{id:'asc'}});
        const reviewed = new Map(reviews.map(r => [r.analysisId,r.topic]));
        for (const v of videos) {
          const analysis = v.aiAnalysis;
          if (!analysis || !reviewed.has(analysis.id)) continue;
          analysis.topic = reviewed.get(analysis.id)!;
          labels[analysis.id] = analysis.topic;
        }
      }
      const data=trendReport(videos,days==='7'?7:14,end,channel?Number(channel):undefined,labels,!!fixture,allowed());
      res.json({success:true,data});
    } catch(error){next(error)}
  });
  router.get(['/performance','/internal/performance'], async (_req, res, next) => {
    try { res.json({ success: true, data: { ...context(), rows: performanceRows(await load(_req.query.channel), allowed()) } }); } catch (error) { next(error); }
  });
  router.get(live()?['/monitoring','/internal/monitoring']:'/monitoring', async (req, res, next) => {
    let thresholds: AlertThresholds;
    try {
      const query = Object.fromEntries(['minAbsolute', 'minPercent'].filter(k => req.query[k] !== undefined).map(k => [k, Number(req.query[k])]));
      thresholds = thresholdsFrom(query);
    } catch { return res.status(400).json({ success: false, message: 'Ngưỡng không hợp lệ' }); }
    try { res.json({ success: true, data: { ...context(), ...(live()&&req.query.channel?{channel:Number(req.query.channel)}:{}),thresholds, rows: (await load(req.query.channel)).map(v => monitorVideo(v, thresholds, allowed())) } }); } catch (error) { next(error); }
  });
  router.get('/alerts', async (_req, res, next) => {
    try {
      const rows = demo() || !allowed() ? [] : await database.analyticsAlertV2.findMany({ orderBy: { id: 'desc' }, take: 200, include: { socialContent: { select: { competitorId: true, title: true, url: true } } } });
      res.json({ success: true, data: { ...context(), rows } });
    } catch (error) { next(error); }
  });
  router.post('/monitoring/run', async (req, res, next) => {
    const expected = process.env.COLLECTION_SERVICE_TOKEN, supplied = req.get('x-workflow-token');
    if (!expected || !supplied || Buffer.byteLength(expected) !== Buffer.byteLength(supplied) || !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) return res.status(401).json({ success: false, message: 'Service authentication required' });
    if (!allowed()) return res.status(403).json({ success: false, message: 'Chưa xác nhận quyền sử dụng chỉ số dẫn xuất' });
    let thresholds: AlertThresholds;
    try { thresholds = thresholdsFrom(req.body?.thresholds); } catch { return res.status(400).json({ success: false, message: 'Ngưỡng không hợp lệ' }); }
    try {
      const rows = (await load(req.body?.channel)).map(v => monitorVideo(v, thresholds));
      const candidates = rows.flatMap(row => row.alerts.map(a => ({ contentId: row.id, fromMetricId: a.fromMetricId, toMetricId: a.toMetricId, signal: a.signal, severity: a.severity, evidence: JSON.parse(JSON.stringify({ ...a.evidence as object, title: row.title, url: row.url })), thresholds: { ...thresholds } })));
      // Demo mode returns candidates without creating any database client operation.
      const created = demo() ? 0 : await database.$transaction(async tx => (await tx.analyticsAlertV2.createMany({ data: candidates, skipDuplicates: true })).count);
      res.json({ success: true, data: { ...context(), created, candidateCount: candidates.length, deduplicated: demo() ? 0 : candidates.length - created, candidates: demo() ? candidates : undefined } });
    } catch (error) { next(error); }
  });
  return router;
}
export default createAnalyticsV2Router();
