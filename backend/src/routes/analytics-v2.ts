import {live,liveReport,permits} from '../services/live-v2';
import { trendReport } from '../services/trends-v2';
import { demoEnd, topicDemo } from '../services/trends-demo';
import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../prisma/client';
import { defaultThresholds, monitorVideo, performanceRows, type AlertThresholds } from '../services/analytics-v2';
import { requireRole } from '../auth/session';
import { getAllowedOrigins, hasTrustedOrigin } from '../auth/config';
import { insightRoutes } from './insights';
import type { Stub } from '../services/insights';

type AlertEmailConfig = {
  enabled: boolean;
  recipientEmail: string;
  minAbsolute: number;
  minPercent: number;
  minSeverity: 'all' | 'high';
};
const EMAIL_RE = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/;
function defaultAlertEmailConfig(): AlertEmailConfig {
  const user = (process.env.AUTH_USERNAME ?? '').trim().toLowerCase();
  return {
    enabled: true,
    recipientEmail: EMAIL_RE.test(user) ? user : '',
    minAbsolute: defaultThresholds.minAbsolute,
    minPercent: defaultThresholds.minPercent,
    minSeverity: 'all',
  };
}
async function loadAlertEmailConfig(database: PrismaClient): Promise<AlertEmailConfig> {
  const base = defaultAlertEmailConfig();
  if (!live() || !database.workflowLog) return base;
  const row = await database.workflowLog.findFirst({ where: { workflowName: 'WF05_ALERT_CONFIG' }, orderBy: { id: 'desc' } });
  if (!row?.errorMessage) return base;
  try {
    const parsed = JSON.parse(row.errorMessage) as Partial<AlertEmailConfig>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : base.enabled,
      recipientEmail: typeof parsed.recipientEmail === 'string' && EMAIL_RE.test(parsed.recipientEmail) ? parsed.recipientEmail : base.recipientEmail,
      minAbsolute: typeof parsed.minAbsolute === 'number' && Number.isFinite(parsed.minAbsolute) && parsed.minAbsolute >= 0 && parsed.minAbsolute <= 1000000 ? parsed.minAbsolute : base.minAbsolute,
      minPercent: typeof parsed.minPercent === 'number' && Number.isFinite(parsed.minPercent) && parsed.minPercent >= 0 && parsed.minPercent <= 1000000 ? parsed.minPercent : base.minPercent,
      minSeverity: parsed.minSeverity === 'high' ? 'high' : 'all',
    };
  } catch { return base; }
}
async function gatewayStatus() {
  if (!live() || !process.env.COLLECTION_SERVICE_TOKEN) return { configured: false, user: null as string | null };
  try {
    const r = await fetch('http://gateway:8080/status', { headers: { 'x-workflow-token': process.env.COLLECTION_SERVICE_TOKEN }, signal: AbortSignal.timeout(2500) });
    if (!r.ok) return { configured: false, user: null as string | null };
    const json = await r.json() as { configured?: { gmail?: boolean }; gmailUser?: string | null };
    return { configured: json.configured?.gmail === true, user: json.gmailUser ?? null };
  } catch { return { configured: false, user: null as string | null }; }
}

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
      const savedCfg = req.query.minAbsolute === undefined && req.query.minPercent === undefined ? await loadAlertEmailConfig(database) : null;
      const query = savedCfg
        ? { minAbsolute: savedCfg.minAbsolute, minPercent: savedCfg.minPercent }
        : Object.fromEntries(['minAbsolute', 'minPercent'].filter(k => req.query[k] !== undefined).map(k => [k, Number(req.query[k])]));
      thresholds = thresholdsFrom(query);
    } catch { return res.status(400).json({ success: false, message: 'Ngưỡng không hợp lệ' }); }
    try { res.json({ success: true, data: { ...context(), ...(live()&&req.query.channel?{channel:Number(req.query.channel)}:{}),thresholds, rows: (await load(req.query.channel)).map(v => monitorVideo(v, thresholds, allowed())) } }); } catch (error) { next(error); }
  });
  router.get('/alert-email', async (_req, res, next) => {
    try {
      const [config, smtp, logs] = await Promise.all([
        loadAlertEmailConfig(database),
        gatewayStatus(),
        database.workflowLog
          ? database.workflowLog.findMany({ where: { workflowName: 'WF05_ALERT_EMAIL' }, orderBy: { id: 'desc' }, take: 10 })
          : Promise.resolve([]),
      ]);
      res.json({ success: true, data: { config, smtp, logs: logs.map(l => ({ id: l.id, status: l.status, count: l.recordsProcessed, detail: l.errorMessage, at: l.startedAt })) } });
    } catch (error) { next(error); }
  });
  router.put('/alert-email', requireRole('operator'), async (req, res, next) => {
    if (!hasTrustedOrigin(req.get('origin'), getAllowedOrigins())) return res.status(403).json({ success: false, message: 'Nguồn yêu cầu không được phép.' });
    const body = req.body ?? {};
    const enabled = Boolean(body.enabled);
    const recipientEmail = typeof body.recipientEmail === 'string' ? body.recipientEmail.trim().toLowerCase() : '';
    const minAbsolute = Number(body.minAbsolute), minPercent = Number(body.minPercent);
    const minSeverity = body.minSeverity === 'high' ? 'high' : 'all';
    if (enabled && !EMAIL_RE.test(recipientEmail)) return res.status(400).json({ success: false, message: 'Email nhận cảnh báo không hợp lệ.' });
    if (recipientEmail && !EMAIL_RE.test(recipientEmail)) return res.status(400).json({ success: false, message: 'Email nhận cảnh báo không hợp lệ.' });
    if (!Number.isFinite(minAbsolute) || minAbsolute < 0 || minAbsolute > 1000000 || !Number.isFinite(minPercent) || minPercent < 0 || minPercent > 1000000) {
      return res.status(400).json({ success: false, message: 'Ngưỡng cảnh báo phải nằm trong khoảng 0 đến 1.000.000.' });
    }
    const config: AlertEmailConfig = { enabled, recipientEmail, minAbsolute, minPercent, minSeverity };
    try {
      if (database.workflowLog) {
        await database.workflowLog.create({ data: { workflowName: 'WF05_ALERT_CONFIG', status: enabled ? 'ON' : 'OFF', startedAt: new Date(), finishedAt: new Date(), errorMessage: JSON.stringify(config) } });
      }
      res.json({ success: true, data: { config } });
    } catch (error) { next(error); }
  });
  router.post('/alert-email/test', requireRole('operator'), async (req, res, next) => {
    if (!hasTrustedOrigin(req.get('origin'), getAllowedOrigins())) return res.status(403).json({ success: false, message: 'Nguồn yêu cầu không được phép.' });
    if (!live() || !process.env.COLLECTION_SERVICE_TOKEN) return res.status(400).json({ success: false, message: 'Chức năng gửi Gmail chỉ hoạt động trong chế độ LIVE.' });
    try {
      const cfg = await loadAlertEmailConfig(database);
      const to = (typeof req.body?.recipientEmail === 'string' && req.body.recipientEmail.trim() ? req.body.recipientEmail.trim().toLowerCase() : cfg.recipientEmail);
      if (!EMAIL_RE.test(to)) return res.status(400).json({ success: false, message: 'Hãy nhập email nhận cảnh báo hợp lệ.' });
      const thresholds = thresholdsFrom({ minAbsolute: cfg.minAbsolute, minPercent: cfg.minPercent });
      const rows = (await load()).map(v => monitorVideo(v, thresholds, allowed()));
      const realAlerts = rows.flatMap(row => row.alerts
        .filter(a => cfg.minSeverity !== 'high' || a.severity === 'high')
        .map(a => {
          const ev = a.evidence as { before?: number | null; after?: number | null; delta?: number | null; percent?: number | null; hours?: number | null };
          return { competitorName: row.competitorName, title: row.title, url: row.url, signal: a.signal, severity: a.severity, before: ev.before ?? null, after: ev.after ?? null, delta: ev.delta ?? null, percent: ev.percent ?? null, hours: ev.hours ?? null, fromMetricId: a.fromMetricId, toMetricId: a.toMetricId };
        }));
      const testMode = realAlerts.length === 0;
      const alertsToSend = realAlerts.length ? realAlerts : [{
        competitorName: rows[0]?.competitorName ?? 'Kênh đối thủ',
        title: rows[0]?.title ?? 'Video thử nghiệm kết nối cảnh báo WF05',
        url: rows[0]?.url ?? '',
        signal: 'views_growth',
        severity: 'high',
        before: 1000, after: 1500, delta: 500, percent: 50, hours: 3, fromMetricId: 0, toMetricId: 0,
      }];
      const gw = await fetch('http://gateway:8080/alert-email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-workflow-token': process.env.COLLECTION_SERVICE_TOKEN },
        body: JSON.stringify({ to, alerts: alertsToSend, thresholds, testMode: true }),
        signal: AbortSignal.timeout(20000),
      });
      const result = await gw.json().catch(() => ({ sent: false, error: 'GATEWAY_ERROR' })) as { sent?: boolean; error?: string; to?: string; count?: number };
      if (database.workflowLog) {
        await database.workflowLog.create({
          data: {
            workflowName: 'WF05_ALERT_EMAIL',
            status: gw.ok && result.sent ? 'SENT' : 'ERROR',
            startedAt: new Date(), finishedAt: new Date(),
            recordsProcessed: alertsToSend.length,
            errorMessage: gw.ok && result.sent ? `Đã gửi thử tới ${to} (${alertsToSend.length} cảnh báo)` : `Lỗi gửi tới ${to}: ${result.error ?? 'HTTP_' + gw.status}`,
          },
        });
      }
      if (!gw.ok || !result.sent) {
        const msg = result.error === 'GMAIL_NOT_CONFIGURED'
          ? 'Chưa cấu hình Mật khẩu ứng dụng Gmail. Hãy chạy lệnh: python3 -B tools/v2-demo/live.py gmail'
          : result.error === 'EMAIL_QUOTA_LOCKED'
          ? 'Đã chạm giới hạn 30 email cảnh báo trong ngày.'
          : `Gửi Gmail thất bại (${result.error ?? 'HTTP ' + gw.status}).`;
        return res.status(gw.status === 503 ? 400 : 502).json({ success: false, code: result.error, message: msg });
      }
      res.json({ success: true, data: { sent: true, to, count: alertsToSend.length, usedSample: testMode } });
    } catch (error) { next(error); }
  });
  router.post('/internal/alert-email-log', async (req, res, next) => {
    const expected = process.env.COLLECTION_SERVICE_TOKEN, supplied = req.get('x-workflow-token');
    if (!expected || !supplied || Buffer.byteLength(expected) !== Buffer.byteLength(supplied) || !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) return res.status(401).json({ success: false, message: 'Service authentication required' });
    try {
      const sent = req.body?.sent === true;
      const to = typeof req.body?.to === 'string' ? req.body.to.slice(0, 120) : '';
      const count = Number.isSafeInteger(req.body?.count) ? req.body.count : 0;
      const executionId = typeof req.body?.executionId === 'string' ? req.body.executionId.slice(0, 40) : '';
      const err = typeof req.body?.error === 'string' ? req.body.error.slice(0, 120) : '';
      if (database.workflowLog) {
        await database.workflowLog.create({
          data: {
            workflowName: 'WF05_ALERT_EMAIL',
            status: sent ? 'SENT' : 'ERROR',
            startedAt: new Date(), finishedAt: new Date(),
            recordsProcessed: count,
            errorMessage: sent
              ? `WF05 #${executionId} đã gửi ${count} cảnh báo tới ${to}`
              : `WF05 #${executionId} gửi tới ${to} thất bại: ${err || 'UNKNOWN'}`,
          },
        });
      }
      res.json({ success: true, data: { logged: true, sent, to, count } });
    } catch (error) { next(error); }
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
    try {
      const savedCfg = req.body?.thresholds === undefined ? await loadAlertEmailConfig(database) : null;
      thresholds = thresholdsFrom(req.body?.thresholds ?? (savedCfg ? { minAbsolute: savedCfg.minAbsolute, minPercent: savedCfg.minPercent } : undefined));
    } catch { return res.status(400).json({ success: false, message: 'Ngưỡng không hợp lệ' }); }
    try {
      const alertCfg = await loadAlertEmailConfig(database);
      const rows = (await load(req.body?.channel)).map(v => monitorVideo(v, thresholds));
      const candidates = rows.flatMap(row => row.alerts.map(a => ({ contentId: row.id, fromMetricId: a.fromMetricId, toMetricId: a.toMetricId, signal: a.signal, severity: a.severity, evidence: JSON.parse(JSON.stringify({ ...a.evidence as object, title: row.title, url: row.url, competitorName: row.competitorName })), thresholds: { ...thresholds } })));
      // Demo mode returns candidates without creating any database client operation.
      let created = 0;
      let newAlerts: unknown[] | undefined;
      if (!demo()) {
        const result = await database.$transaction(async tx => {
          const existing = live() && candidates.length && tx.analyticsAlertV2.findMany
            ? await tx.analyticsAlertV2.findMany({ where: { contentId: { in: [...new Set(candidates.map(c => c.contentId))] } }, select: { contentId: true, fromMetricId: true, toMetricId: true, signal: true } })
            : [];
          const seen = new Set(existing.map(e => `${e.contentId}:${e.fromMetricId}:${e.toMetricId}:${e.signal}`));
          const inserted = (await tx.analyticsAlertV2.createMany({ data: candidates, skipDuplicates: true })).count;
          const fresh = live() ? candidates.filter(c => !seen.has(`${c.contentId}:${c.fromMetricId}:${c.toMetricId}:${c.signal}`)).map(c => {
            const ev = c.evidence as { competitorName?: string; title?: string; url?: string; before?: number | null; after?: number | null; delta?: number | null; percent?: number | null; hours?: number | null };
            return { competitorName: ev.competitorName ?? 'Đối thủ', title: ev.title ?? '', url: ev.url ?? '', signal: c.signal, severity: c.severity, before: ev.before ?? null, after: ev.after ?? null, delta: ev.delta ?? null, percent: ev.percent ?? null, hours: ev.hours ?? null, fromMetricId: c.fromMetricId, toMetricId: c.toMetricId };
          }) : undefined;
          return { inserted, fresh };
        });
        created = result.inserted;
        newAlerts = result.fresh;
      }
      res.json({ success: true, data: { ...context(), created, candidateCount: candidates.length, deduplicated: demo() ? 0 : candidates.length - created, candidates: demo() ? candidates : undefined, ...(live() ? { newAlerts: newAlerts ?? [], thresholds, alertEmail: { enabled: alertCfg.enabled, recipientEmail: alertCfg.recipientEmail, minSeverity: alertCfg.minSeverity } } : {}) } });
    } catch (error) { next(error); }
  });
  return router;
}
export default createAnalyticsV2Router();
