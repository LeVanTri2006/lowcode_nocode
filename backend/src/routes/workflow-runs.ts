import {live,permits,channelScope,multiChannel} from '../services/live-v2';
import {prepareLabels,taskKey} from '../services/ai-v2';
import { pendingLabels } from './ai-v2';
import { randomUUID } from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { getAllowedOrigins, getAuthConfig, hasTrustedOrigin } from '../auth/config';
import { requireRole } from '../auth/session';
import { dispatchWf01Webhook, Wf01WebhookError } from '../services/wf01Webhook';
import { dispatchN8nWebhook, N8nWebhookError, validateN8nWebhookConfig } from '../services/n8nWebhook';
import { prisma } from '../prisma/client';

type DispatchWebhook = typeof dispatchWf01Webhook;
type DispatchConfiguredWebhook = (url: string, token: string) => Promise<void>;

export function createWorkflowRunHandler(dispatchWebhook: DispatchWebhook = dispatchWf01Webhook): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!hasTrustedOrigin(req.get('origin'), getAllowedOrigins())) {
      res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED', message: 'Nguồn yêu cầu không được phép.' });
      return;
    }
    if (!getAuthConfig()) {
      res.status(503).json({ success: false, code: 'AUTH_NOT_CONFIGURED', message: 'Đăng nhập chưa được cấu hình trên máy chủ.' });
      return;
    }

    try {
      let payload: { batchId: string; mode: string; limit: number; competitorId: number } | undefined;
      if (process.env.WF01_V2_ENABLED === 'true') {
        payload = { batchId: req.body?.batchId ?? randomUUID(), mode: req.body?.mode ?? 'refresh', limit: req.body?.limit ?? 120, competitorId: req.body?.competitorId };
        if (!Number.isInteger(payload.competitorId) || payload.competitorId < (multiChannel()?0:1) || !/^[A-Za-z0-9_-]{8,100}$/.test(payload.batchId) || !['initial', 'refresh'].includes(payload.mode) || !Number.isInteger(payload.limit) || payload.limit < 1 || payload.limit > 10000) {
          res.status(400).json({ success: false, message: 'Invalid collection parameters' });
          return;
        }
      }
      await dispatchWebhook(process.env.N8N_WF01_WEBHOOK_URL, process.env.N8N_WF01_WEBHOOK_TOKEN, { body: payload });
      res.status(202).json({
        success: true,
        data: { status: 'accepted' as const, ...(payload ? { batchId: payload.batchId } : {}) },
        message: 'Đã gửi yêu cầu chạy WF01; Webhook đã tiếp nhận. Chưa xác nhận workflow hoàn tất.',
      });
    } catch (error) {
      if (error instanceof Wf01WebhookError) {
        res.status(error.status).json({ success: false, code: error.code, message: error.message });
        return;
      }
      res.status(502).json({ success: false, code: 'WF01_WEBHOOK_CONNECTION_ERROR', message: 'Không thể gửi yêu cầu tới Webhook WF01.' });
    }
  };
}

export function createWorkflowRunRouter(dispatchWebhook: DispatchWebhook = dispatchWf01Webhook) {
  const router = Router();
  router.post('/wf01/run', requireRole('operator'), createWorkflowRunHandler(dispatchWebhook));
  router.post('/wf03/run', requireRole('operator'), createWf03RunHandler());
  router.post('/wf04/run', requireRole('operator'), createWf04RunHandler());
  router.post('/wf06/run', requireRole('operator'), createGenericWfRunHandler('WF06'));
  router.post('/wf07/run', requireRole('operator'), createGenericWfRunHandler('WF07'));
  router.post('/wf08/run', requireRole('operator'), createGenericWfRunHandler('WF08'));
  router.post('/wf09/run', requireRole('operator'), createGenericWfRunHandler('WF09'));
  router.post('/wf10/run', requireRole('operator'), createGenericWfRunHandler('WF10'));
  return router;
}

export function createWf03RunHandler({
  countUnanalysed = async () => process.env.WF03_V2_ENABLED === 'true' && (live()?permits('ai'):process.env.AI_V2_LAB_ENABLED === 'true')
    ? (await pendingLabels(prisma)).length : prisma.socialContent.count({ where: { aiAnalysis: { is: null } } }),
  dispatchWebhook = (url, token) => dispatchN8nWebhook('WF03', url, token),
  cooldownMs = 30_000,
  now = Date.now,
}: {
  countUnanalysed?: () => Promise<number>;
  dispatchWebhook?: DispatchConfiguredWebhook;
  cooldownMs?: number;
  now?: () => number;
} = {}): RequestHandler {
  const activeOperators = new Set<string>();
  const lastAcceptedAt = new Map<string, number>();

  return async (req: Request, res: Response) => {
    if (!hasTrustedOrigin(req.get('origin'), getAllowedOrigins())) {
      res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED', message: 'Nguồn yêu cầu không được phép.' });
      return;
    }
    if (!getAuthConfig()) {
      res.status(503).json({ success: false, code: 'AUTH_NOT_CONFIGURED', message: 'Đăng nhập chưa được cấu hình trên máy chủ.' });
      return;
    }

    const username = req.session.authUser?.username;
    if (!username) {
      res.status(401).json({ success: false, code: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' });
      return;
    }
    const timestamp = now();
    for (const [operator, acceptedAt] of lastAcceptedAt) {
      if (timestamp - acceptedAt >= cooldownMs) lastAcceptedAt.delete(operator);
    }
    if (activeOperators.has(username)) {
      res.status(409).json({ success: false, code: 'WF03_RUN_REQUEST_ACTIVE', message: 'Yêu cầu phân tích WF03 của bạn đang được gửi.' });
      return;
    }
    const acceptedAt = lastAcceptedAt.get(username);
    if (acceptedAt !== undefined && timestamp - acceptedAt < cooldownMs) {
      res.status(429).json({ success: false, code: 'WF03_RUN_COOLDOWN', message: 'WF03 vừa nhận một yêu cầu. Vui lòng đợi trước khi gửi yêu cầu khác.' });
      return;
    }

    activeOperators.add(username);
    let selection:string|undefined;
    try {
      const retry=req.body?.retry;
      if(retry!==undefined){
        const refuse=(message:string)=>{res.status(422).json({success:false,message})};
        if(!live()||!permits('ai')||process.env.WF03_V2_ENABLED!=='true'||!Number.isSafeInteger(retry?.id)||typeof retry?.key!=='string')
          return refuse('Không thể thử lại video này.');
        const video=await prisma.socialContent.findFirst({where:{id:retry.id,platform:'youtube',aiAnalysis:null,competitor:channelScope()}});
        if(!video||taskKey(prepareLabels(video,process.env.WF03_V2_MODEL!))!==retry.key)
          return refuse('Video đã thay đổi hoặc đã có kết quả. Hãy tải lại.');
        const usage=await fetch('http://gateway:8080/status',{headers:{'x-workflow-token':process.env.COLLECTION_SERVICE_TOKEN!},signal:AbortSignal.timeout(3000)});
        if(!usage.ok)return refuse('Không kiểm tra được hạn mức Gemini.');
        const retryChannel=(await prisma.competitor.findUniqueOrThrow({where:{id:video.competitorId}})).channelId;
        const {rows}=await usage.json() as {rows:{scope?:string;workflow:string;key:string;state:string;retry?:boolean;http?:number}[]};
        if(rows.some(r=>r.workflow==='WF03'&&(r.scope??process.env.LIVE_CHANNEL)===retryChannel&&r.retry&&r.state==='RESERVED'))return refuse('Đã dùng lượt thử lại. Bạn có thể nhập nhãn thủ công.');
        if(!rows.some(r=>r.workflow==='WF03'&&r.key===retry.key&&r.state==='RECEIVED'&&r.http===200))
          return refuse('Không tìm thấy phản hồi Gemini trước đó.');
        const token='queued:'+randomUUID();
        const queued=await prisma.$transaction(async tx=>{
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(30703)::text`;
          if(await tx.aiTaskV2.count({where:{workflow:'WF03',leaseUntil:{gt:new Date()}}}))return false;
          const result=await tx.aiTaskV2.updateMany({where:{key:retry.key,workflow:'WF03',analysisId:null,state:{in:['INVALID','INSUFFICIENT']}},
            data:{leaseToken:token,leaseUntil:new Date(Date.now()+60000)}});
          return result.count===1;
        });
        if(!queued)return refuse('Video đã được xử lý hoặc WF03 đang chạy. Kiểm tra nhật ký.');
        selection=token;
      }
      const channel=live()?req.body?.channel:undefined;
      const pendingCount = selection?1:channel?(await pendingLabels(prisma,channel)).length:await countUnanalysed();
      if (pendingCount === 0) {
        res.status(200).json({
          success: true,
          data: { status: 'no_work' as const, pendingCount: 0 },
          message: 'Không có nội dung mới cần phân tích AI.',
        });
        return;
      }

      const useV2 = process.env.WF03_V2_ENABLED === 'true';
      if (useV2 && (live()?!permits('ai'):process.env.AI_V2_LAB_ENABLED !== 'true')) {
        res.status(403).json({ success: false, code: 'WF03_V2_LAB_ONLY' });
        return;
      }
      const configured = validateN8nWebhookConfig('WF03',
        useV2 ? process.env.N8N_WF03_V2_WEBHOOK_URL : process.env.N8N_WF03_WEBHOOK_URL,
        useV2 ? process.env.N8N_WF03_V2_WEBHOOK_TOKEN : process.env.N8N_WF03_WEBHOOK_TOKEN);
      if(channel)await dispatchN8nWebhook('WF03',configured.url.toString(),configured.token,{body:{channel}});
      else await dispatchWebhook(configured.url.toString(), configured.token);
      lastAcceptedAt.set(username, now());
      res.status(202).json({
        success: true,
        data: { status: 'accepted' as const, pendingCount },
        message: 'Đã tiếp nhận yêu cầu phân tích. Chưa xác nhận WF03 đã hoàn tất hoặc lưu kết quả.',
      });
    } catch (error) {
      if(selection)await prisma.aiTaskV2.updateMany({where:{leaseToken:selection},data:{leaseToken:null,leaseUntil:null}});
      if (error instanceof N8nWebhookError) {
        res.status(error.status).json({ success: false, code: error.code, message: error.message });
        return;
      }
      res.status(500).json({ success: false, code: 'WF03_PENDING_COUNT_FAILED', message: 'Không thể kiểm tra nội dung đang chờ phân tích.' });
    } finally {
      activeOperators.delete(username);
    }
  };
}

export function createWf04RunHandler({
  countEligiblePerformanceData = () => prisma.socialContent.count({ where: { socialMetrics: { some: {} } } }),
  dispatchWebhook = (url, token, onSummary) => dispatchN8nWebhook('WF04', url, token, {onSummary}),
  cooldownMs = 30_000,
  now = Date.now,
}: {
  countEligiblePerformanceData?: () => Promise<number>;
  dispatchWebhook?: (url:string,token:string,onSummary?:(value:string)=>void)=>Promise<void>;
  cooldownMs?: number;
  now?: () => number;
} = {}): RequestHandler {
  const activeOperators = new Set<string>();
  const lastAcceptedAt = new Map<string, number>();

  return async (req: Request, res: Response) => {
    if (!hasTrustedOrigin(req.get('origin'), getAllowedOrigins())) {
      res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED', message: 'Nguồn yêu cầu không được phép.' });
      return;
    }
    if (!getAuthConfig()) {
      res.status(503).json({ success: false, code: 'AUTH_NOT_CONFIGURED', message: 'Đăng nhập chưa được cấu hình trên máy chủ.' });
      return;
    }

    const username = req.session.authUser?.username;
    if (!username) {
      res.status(401).json({ success: false, code: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' });
      return;
    }
    const timestamp = now();
    for (const [operator, acceptedAt] of lastAcceptedAt) {
      if (timestamp - acceptedAt >= cooldownMs) lastAcceptedAt.delete(operator);
    }
    if (activeOperators.has(username)) {
      res.status(409).json({ success: false, code: 'WF04_RUN_REQUEST_ACTIVE', message: 'Yêu cầu phân tích WF04 của bạn đang được gửi.' });
      return;
    }
    const acceptedAt = lastAcceptedAt.get(username);
    if (acceptedAt !== undefined && timestamp - acceptedAt < cooldownMs) {
      res.status(429).json({ success: false, code: 'WF04_RUN_COOLDOWN', message: 'WF04 vừa nhận một yêu cầu. Vui lòng đợi trước khi gửi yêu cầu khác.' });
      return;
    }

    activeOperators.add(username);
    try {
      const channel=live()?req.body?.channel:undefined;
      const eligibleCount = channel?await prisma.socialContent.count({where:{competitorId:channel,socialMetrics:{some:{}}}}):await countEligiblePerformanceData();
      if (eligibleCount === 0) {
        res.status(200).json({
          success: true,
          data: { status: 'no_work' as const, eligibleCount: 0 },
          message: 'Chưa có nội dung nào được ghi nhận chỉ số để phân tích hiệu suất.',
        });
        return;
      }

      const configured = validateN8nWebhookConfig('WF04', process.env.N8N_WF04_WEBHOOK_URL, process.env.N8N_WF04_WEBHOOK_TOKEN);
      let summary:string|undefined;
      if(channel)await dispatchN8nWebhook('WF04',configured.url.toString(),configured.token,{body:{channel},onSummary:value=>{summary=value}});
      else await dispatchWebhook(configured.url.toString(), configured.token,live()?value=>{summary=value}:undefined);
      lastAcceptedAt.set(username, now());
      res.status(202).json({
        success: true,
        data: { status: 'accepted' as const, eligibleCount, summary },
        message: 'Đã tiếp nhận yêu cầu chạy WF04. Chưa xác nhận workflow đã hoàn tất hoặc lưu kết quả.',
      });
    } catch (error) {
      if (error instanceof N8nWebhookError) {
        res.status(error.status).json({ success: false, code: error.code, message: error.message });
        return;
      }
      res.status(500).json({ success: false, code: 'WF04_INPUT_CHECK_FAILED', message: 'Không thể kiểm tra dữ liệu chỉ số cho WF04.' });
    } finally {
      activeOperators.delete(username);
    }
  };
}

export function createGenericWfRunHandler(workflowCode: 'WF06' | 'WF07' | 'WF08' | 'WF09' | 'WF10'): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!hasTrustedOrigin(req.get('origin'), getAllowedOrigins())) {
      res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED', message: 'Nguồn yêu cầu không được phép.' });
      return;
    }
    const envUrl = process.env[`N8N_${workflowCode}_WEBHOOK_URL`];
    const envToken = process.env[`N8N_${workflowCode}_WEBHOOK_TOKEN`];

    if (envUrl && envToken) {
      try {
        let summary:string|undefined;
        await dispatchN8nWebhook(workflowCode, envUrl, envToken,{body:live()?{channel:req.body?.channel,days:7}:undefined,onSummary:live()&&String(workflowCode)==='WF05'?value=>{summary=value}:undefined});
        res.status(202).json({
          success: true,
          data: { status: 'accepted' as const, summary },
          message: `Đã gửi yêu cầu chạy ${workflowCode} tới Webhook n8n.`,
        });
        return;
      } catch (error) {
        if (error instanceof N8nWebhookError) {
          res.status(error.status).json({ success: false, code: error.code, message: error.message });
          return;
        }
        res.status(502).json({ success: false, code: `${workflowCode}_WEBHOOK_ERROR`, message: `Không thể kết nối Webhook ${workflowCode}.` });
        return;
      }
    }

    res.status(200).json({
      success: true,
      data: { status: 'accepted' as const },
      message: `Đã tiếp nhận yêu cầu chạy ${workflowCode}.`,
    });
  };
}

export default createWorkflowRunRouter();
