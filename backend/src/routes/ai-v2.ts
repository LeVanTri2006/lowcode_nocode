import {randomUUID} from 'node:crypto';
import {vps,live,permits,channelScope,multiChannel} from '../services/live-v2';
import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

// Tolerate 1-ULP float rounding across PostgreSQL jsonb round-trips while keeping exact checks on keys, integers, and strings.
function sameSnapshot(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (!Number.isFinite(a) || !Number.isFinite(b) || Number.isInteger(a) || Number.isInteger(b)) return false;
    return Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => sameSnapshot(v, b[i]));
  }
  const ak = Object.keys(a as Record<string, unknown>), bk = Object.keys(b as Record<string, unknown>);
  if (ak.length !== bk.length) return false;
  return ak.every(k => Object.prototype.hasOwnProperty.call(b, k) && sameSnapshot((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
import { serviceOnly } from './insights';
import { advance, liveSnapshot, demoSnapshot } from '../services/insights';
import { MAX_TASK_LEASE_MS, labelOutcome, labelSchema, claimTask, finishTask, prepareLabels, recoverExpired, stagePrompt, narrativeSchema, taskKey, validateLabels, validateNarrative, type Job } from '../services/ai-v2';

const configuredModel = (workflow: string) => {
  const value = process.env[workflow + '_V2_MODEL'];
  if (!value || !/^(models\/)?[a-zA-Z0-9._-]{1,100}$/.test(value)) throw Error('MODEL_NOT_CONFIGURED');
  return value;
};
import { requireRole } from '../auth/session';
import { getAllowedOrigins, hasTrustedOrigin } from '../auth/config';

// WF10 uses the immutable all-channel plan produced today, even after a later measurement.
async function reportInput(db:PrismaClient,key:string){
  const {windows}=await import('../services/vps-cycle');
  const {day,report}=windows(Date.now());
  if(!report||!permits('ai'))throw Error('Outside report window');
  const row=await db.insightSnapshot.findUniqueOrThrow({where:{key}});
  const data=row.payload as unknown as ReturnType<typeof demoSnapshot>;
  if(data.key!==key||data.source!=='youtube'||data.config.channel!=='all'||row.stage<9)throw Error('Invalid plan');
  const plan=stagePrompt(data,9,configuredModel('WF09'));
  const ready=await db.aiTaskV2.findFirst({where:{key:taskKey(plan),state:'READY',updatedAt:{gte:day}}});
  if(!ready)throw Error('Plan unavailable');
  return data;
}

export async function pendingLabels(db: PrismaClient,channel?:number) {
  const model = configuredModel('WF03');
  // A short-lived operator selection takes precedence over the normal batch.
  if(live()){
    const selected=await db.aiTaskV2.findFirst({where:{workflow:'WF03',state:{in:['INVALID','INSUFFICIENT']},
      leaseToken:{startsWith:'queued:'},leaseUntil:{gt:new Date()}}});
    if(selected){
      const job=selected.input as unknown as Job;
      if(!('content' in job))return [];
      const video=await db.socialContent.findFirst({where:{id:job.content.id,competitorId:channel,aiAnalysis:null,competitor:channelScope()}});
      return video&&taskKey(prepareLabels(video,model))===selected.key?[{id:video.id}]:[];
    }
  }
  const where = { platform: 'youtube',...(live()?{competitor:channelScope(),competitorId:channel}:{}) };
  const last = await db.socialContent.findFirst({ where, orderBy: { id: 'desc' }, select: { id: true } });
  const data: { id: number }[] = [];
  let after = 0;
  // Bound each DB read and freeze the upper ID so failed items cannot starve later content.
  while (last && after < last.id && data.length < 20) {
    const page = await db.socialContent.findMany({ where: { ...where, id: { gt: after, lte: last.id } }, orderBy: { id: 'asc' }, take: 100, select: { id: true, platform: true, title: true, description: true } });
    if (!page.length) break;
    after = page[page.length - 1].id;
    const candidates = page.flatMap(content => {
      try { return [{ id: content.id, key: taskKey(prepareLabels(content, model)) }]; }
      catch { return []; }
    });
    const attempts = await db.aiTaskV2.findMany({ where: { key: { in: candidates.map(c => c.key) } }, select: { key: true } });
    const seen = new Set(attempts.map(attempt => attempt.key));
    data.push(...candidates.filter(c => !seen.has(c.key)).slice(0, 20 - data.length).map(c => ({ id: c.id })));
  }
  return data;
}

export function aiV2Routes(db: PrismaClient) {
  const router = Router();
  router.use('/internal', serviceOnly, (_req, res, next) => {
    if (live() ? !permits('ai') : process.env.AI_V2_LAB_ENABLED !== 'true') return res.sendStatus(403);
    next();
  });
  router.get('/internal/claim/:key',async(req,res)=>{
    if(!live()||!/^[a-f0-9]{64}$/.test(String(req.params.key)))return res.sendStatus(403);
    const row=await db.aiTaskV2.findUnique({where:{key:String(req.params.key)}});
    if(!row||row.state!=='PROCESSING'||!row.leaseUntil||row.leaseUntil<=new Date())return res.sendStatus(409);
    const job=row.input as unknown as Job;
    let quotaScope:string|undefined;
    if(taskKey(job)!==row.key)return res.sendStatus(409);
    if('content' in job){
      const v=await db.socialContent.findFirst({where:{id:job.content.id,competitor:channelScope()}});
      if(!v||taskKey(prepareLabels(v,configuredModel('WF03')))!==row.key)return res.sendStatus(409);
      quotaScope=(await db.competitor.findUniqueOrThrow({where:{id:v.competitorId}})).channelId;
    }else{
      const snapshot=vps()&&job.workflow==='WF10'?await reportInput(db,job.evidenceKey):await liveSnapshot(db,7,job.channel);
      if(!job.facts.length||taskKey(stagePrompt(snapshot,Number(job.workflow.slice(2)),configuredModel(job.workflow)))!==row.key)return res.sendStatus(409);
      const ids=[...new Set(snapshot.rows.map(r=>r.scope.channel))].sort((a,b)=>a-b);
      quotaScope=job.channel?'channel-'+job.channel:ids.length>1?'all-'+ids.join('-'):'all';
    }
    res.json({quotaScope,retry:row.leaseToken?.startsWith('retry:')===true,workflow:job.workflow,prompt:job.prompt,model:job.model,promptVersion:job.promptVersion,
      schema:'facts' in job?(row.leaseToken?.startsWith('retry:400:')?undefined:narrativeSchema(job)):labelSchema});
  });
  router.get('/internal/wf03/contents', async (req, res, next) => {
    try {
      const channel=live()&&req.query.channel?Number(req.query.channel):undefined;
      if(channel!==undefined&&(!Number.isSafeInteger(channel)||channel<1))return res.sendStatus(400);
      const data = await pendingLabels(db,channel);
      res.json({ data });
    } catch (e) {
      if (e instanceof Error && e.message === 'MODEL_NOT_CONFIGURED') return res.status(503).json({ code: e.message });
      next(e);
    }
  });
  router.post('/internal/wf03/prepare', async (req, res, next) => {
    try {
      if (!Number.isSafeInteger(req.body?.id) || req.body.id < 1) return res.sendStatus(400);
      const content = await db.socialContent.findUnique({ where: { id: req.body.id }, include: { aiAnalysis: true } });
      if (!content) return res.sendStatus(404);
      if (content.aiAnalysis && await db.aiTaskV2.findUnique({ where: { key: taskKey(prepareLabels(content, configuredModel('WF03'))) } }))
        return res.json({ shouldCall: false, state: 'EXISTING', analysisId: content.aiAnalysis.id });
      const job=prepareLabels(content,configuredModel('WF03'));
      if(live()&&!content.aiAnalysis){
        const key=taskKey(job),leaseToken='retry:'+randomUUID();
        const acquired=await db.aiTaskV2.updateMany({where:{key,workflow:'WF03',analysisId:null,
          state:{in:['INVALID','INSUFFICIENT']},leaseToken:{startsWith:'queued:'},leaseUntil:{gt:new Date()}},
          data:{state:'PROCESSING',leaseToken,leaseUntil:new Date(Date.now()+120000)}});
        if(acquired.count)return res.json({taskKey:key,leaseToken,state:'PROCESSING',shouldCall:true,model:job.model,prompt:job.prompt});
      }
      const claim = await claimTask(db.aiTaskV2, job, Date.now(), multiChannel() ? MAX_TASK_LEASE_MS : undefined);
      if (!claim.shouldCall && claim.state === 'PROCESSING') return res.status(409).json({ state: claim.state });
      res.json(claim);
    } catch (e) {
      if (e instanceof Error && ['INVALID', 'MODEL_NOT_CONFIGURED'].includes(e.message)) return res.status(e.message === 'INVALID' ? 422 : 503).json({ code: e.message });
      next(e);
    }
  });
  router.post('/internal/stages/:stage/prepare', async (req, res, next) => {
    try {
      if (live() ? !permits('ai') : process.env.ANALYTICS_V2_DEMO !== 'true') return res.sendStatus(403);
      const stage = Number(req.params.stage);
      if (![6, 7, 8, 9, 10].includes(stage)) return res.sendStatus(400);
      let data: ReturnType<typeof demoSnapshot>;
      if (stage === 6) {
        const { days = 7, channel } = req.body ?? {};
        if (![7, 14].includes(days) || (channel !== undefined && (!Number.isSafeInteger(channel) || channel < 1))) return res.sendStatus(400);
        if(live()&&(days!==7||(!multiChannel()&&channel!==undefined)))return res.sendStatus(400);
        data = live()?await liveSnapshot(db,7,channel):demoSnapshot(days, channel);
      } else {
        if (typeof req.body?.key !== 'string' || req.body.stage !== stage - 1) return res.sendStatus(409);
        const row = await db.insightSnapshot.findUnique({ where: { key: req.body.key } });
        if (!row) return res.sendStatus(409);
        data = row.payload as unknown as typeof data;
        // Rebuild from the fixed catalogue to reject changed payloads or mixed sources.
        const expected = vps()&&stage===10?await reportInput(db,row.key):live()?await liveSnapshot(db,7,typeof data.config.channel==='number'?data.config.channel:undefined):demoSnapshot(data.period.days as 7 | 14, typeof data.config.channel === 'number' ? data.config.channel : undefined);
        if (!sameSnapshot(data, JSON.parse(JSON.stringify(expected))) || row.key !== data.key || expected.key !== row.key) return res.sendStatus(403);
        data = expected;
        await recoverExpired(db.aiTaskV2);
        const previous = stagePrompt(data, stage - 1, configuredModel('WF' + String(stage - 1).padStart(2, '0')));
        const completed = await db.aiTaskV2.findUnique({ where: { key: taskKey(previous) } });
        if (!completed || (live() && !['READY','NO_ELIGIBLE_FACTS'].includes(completed.state)) || ['PROCESSING', 'TEMPLATE'].includes(completed.state)) return res.status(409).json({ code: 'PREVIOUS_STAGE_PENDING' });
      }
      const job = stagePrompt(data, stage, configuredModel('WF' + String(stage).padStart(2, '0')));
      const frozen = await advance(db, data, stage);
      if (!frozen) return res.sendStatus(409);
      const claim = await claimTask(db.aiTaskV2, job);
      // A new manual execution may reclaim an unchanged request rejected with HTTP 400, transient 503/429/timeout, or INVALID output.
      // The gateway independently checks the ledger and enforces one retry per scope.
      if(live()&&job.facts.length&&!claim.shouldCall&&['FAILED','INVALID','503','429','TIMEOUT'].includes(claim.state)){
        const ledger=await fetch('http://gateway:8080/status',{headers:{'x-workflow-token':process.env.COLLECTION_SERVICE_TOKEN!},
          signal:AbortSignal.timeout(2000)}).then(r=>r.ok?r.json():null).catch(()=>null);
        const attempts=ledger?.rows?.filter((r:{workflow:string;key:string})=>r.workflow===job.workflow&&r.key===claim.taskKey);
        const lastState=attempts?.at(-1)?.state;
        const canRetry=['HTTP_400','HTTP_503','HTTP_429','TIMEOUT'].includes(lastState)||(claim.state==='INVALID'&&lastState==='RECEIVED');
        if(canRetry&&!attempts.some((r:{retry?:boolean})=>r.retry)){
          const leaseToken=(lastState==='HTTP_400'?'retry:400:':'retry:')+randomUUID();
          const acquired=await db.aiTaskV2.updateMany({where:{key:claim.taskKey,state:claim.state,workflow:job.workflow},
            data:{state:'PROCESSING',leaseToken,leaseUntil:new Date(Date.now()+120000)}});
          if(!acquired.count)return res.status(409).json({state:'PROCESSING'});
          return res.json({taskKey:claim.taskKey,key:data.key,stage,leaseToken,state:'PROCESSING',shouldCall:true,model:job.model,prompt:job.prompt});
        }
      }
      if (!claim.shouldCall && claim.state === 'PROCESSING') return res.status(409).json({ state: claim.state });
      // Empty evidence keeps a template without spending a model request.
      if(live() && !job.facts.length){
        if(claim.shouldCall)await finishTask(db.aiTaskV2,claim.taskKey,claim.leaseToken!,'NO_ELIGIBLE_FACTS',null);
        return res.json({key:data.key,stage,shouldCall:false,state:'NO_ELIGIBLE_FACTS',reason:'NO_ELIGIBLE_FACTS'});
      }
      if (claim.shouldCall && !job.facts.length) {
        await finishTask(db.aiTaskV2, claim.taskKey, claim.leaseToken!, 'READY', { schemaVersion: 1, entries: [] });
        return res.json({ key: data.key, stage, shouldCall: false, state: 'READY', reason: 'NO_ELIGIBLE_FACTS', result: { schemaVersion: 1, entries: [] } });
      }
      res.json({ ...claim, key: data.key, stage, ...(live()&&claim.shouldCall?{schema:narrativeSchema(job)}:{}), ...(!job.facts.length ? { reason: 'NO_ELIGIBLE_FACTS' } : {}) });
    } catch (e) {
      if (e instanceof Error && e.message === 'MODEL_NOT_CONFIGURED') return res.status(503).json({ code: e.message });
      next(e);
    }
  });
  router.post('/internal/complete', async (req, res, next) => {
    try {
      const { taskKey: key, leaseToken, response } = req.body ?? {};
      if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || typeof leaseToken !== 'string' || leaseToken.length > 100) return res.sendStatus(400);
      await recoverExpired(db.aiTaskV2);
      const row = await db.aiTaskV2.findUnique({ where: { key } });
      if (!row) return res.sendStatus(404);
      const job = row.input as unknown as Job;
      const stage = Number(job.workflow.slice(2));
      if (taskKey(job) !== row.key || ![3, 6, 7, 8, 9, 10].includes(stage)) return res.sendStatus(409);
      if (stage >= 6 && !live() && process.env.ANALYTICS_V2_DEMO !== 'true') return res.sendStatus(403);
      const context = stage >= 6 ? { key: job.evidenceKey, stage } : {};
      if (row.state !== 'PROCESSING' || row.leaseToken !== leaseToken) return res.status(409).json({ ...context, state: row.state });
      if(live() && stage>=6 && (vps()&&stage===10?await reportInput(db,job.evidenceKey):await liveSnapshot(db,7,'channel' in job?job.channel:undefined)).key!==job.evidenceKey){
        await finishTask(db.aiTaskV2,key,leaseToken,'SUPERSEDED',null);
        return res.sendStatus(409);
      }
      let state = 'READY', result: object | null = null;
      if (response?.error) {
        const status = response.error.httpCode ?? response.error.statusCode ?? response.error.status ?? response.error.response?.status ?? response.error.cause?.statusCode ?? response.error.code;
        state = status === 429 || status === '429' ? '429' : status === 503 || status === '503' ? '503' : /timeout|timed out/i.test(String(response.error.message ?? '')) ? 'TIMEOUT' : 'FAILED';
      } else {
        if ('content' in job) ({state,result}=labelOutcome(response));
        else try { result = validateNarrative(response, job); }
        catch { state = 'INVALID'; }
      }
      if ('content' in job && state === 'READY') {
        const labels = result as ReturnType<typeof validateLabels>;
        await db.$transaction(async tx => {
          const settled = await finishTask(tx.aiTaskV2, key, leaseToken, state, labels);
          if (!settled.count) return;
          await tx.$queryRaw`SELECT id FROM social_contents WHERE id = ${job.content.id} FOR UPDATE`;
          const current = await tx.socialContent.findUnique({ where: { id: job.content.id }, include: { aiAnalysis: true } });
          if (!current || !current.title.trim() || current.platform !== 'youtube' || job.model !== configuredModel('WF03') || taskKey(prepareLabels(current, job.model)) !== key) {
            await tx.aiTaskV2.update({ where: { key }, data: { state: 'SUPERSEDED' } });
            return;
          }
          if (current.aiAnalysis) {
            // A revision is a proposal only. Preserve the original and all human reviews.
            await tx.aiTaskV2.update({ where: { key }, data: { analysisId: current.aiAnalysis.id } });
            return;
          }
          // Empty update preserves an analysis written concurrently by a legacy worker.
          const analysis = await tx.aiAnalysis.upsert({ where: { contentId: current.id }, update: {}, create: {
            contentId: current.id, topic: labels.topic, category: labels.category, contentType: labels.content_type,
            sentiment: labels.sentiment, keywords: labels.keywords, summary: labels.summary,
            targetAudience: labels.target_audience, keyMessage: labels.key_message,
          } });
          const matches = analysis.topic === labels.topic && analysis.category === labels.category &&
            analysis.contentType === labels.content_type && analysis.sentiment === labels.sentiment &&
            JSON.stringify(analysis.keywords) === JSON.stringify(labels.keywords) && analysis.summary === labels.summary &&
            analysis.targetAudience === labels.target_audience && analysis.keyMessage === labels.key_message;
          await tx.aiTaskV2.update({ where: { key }, data: { analysisId: analysis.id, state: matches ? 'READY' : 'SUPERSEDED' } });
        });
      } else await finishTask(db.aiTaskV2, key, leaseToken, state, result);
      const saved = await db.aiTaskV2.findUnique({ where: { key } });
      res.json({ ...context, ...('content' in job?{contentId:job.content.id}:{}), state: saved!.state, result: saved!.result, analysisId: saved!.analysisId });
    } catch (e) { next(e); }
  });
  router.post('/internal/recover', async (_req, res, next) => {
    try { res.json(await recoverExpired(db.aiTaskV2)); } catch (e) { next(e); }
  });
  // GET only reads completed narrations. It never claims work or calls a model.
  router.get('/narratives', async (req, res, next) => {
    if (live() ? !permits('ai') : (process.env.AI_V2_LAB_ENABLED !== 'true' || process.env.ANALYTICS_V2_DEMO !== 'true')) return res.sendStatus(403);
    try {
      const days = req.query.days ?? '7', channel = req.query.channel;
      if (!['7', '14'].includes(String(days)) || typeof days !== 'string' || (channel !== undefined && (typeof channel !== 'string' || !/^[1-9]\d*$/.test(channel) || !Number.isSafeInteger(+channel)))) return res.sendStatus(400);
      const data = live()?await liveSnapshot(db,days==='7'?7:14,channel?Number(channel):undefined):demoSnapshot(days === '7' ? 7 : 14, channel ? Number(channel) : undefined);
      const stages = await Promise.all([6, 7, 8, 9, 10].map(async stage => {
        const workflow = 'WF' + String(stage).padStart(2, '0');
        if (!process.env[workflow + '_V2_MODEL']) return { stage, state: 'TEMPLATE', result: null };
        const job = stagePrompt(data, stage, configuredModel(workflow));
        const row = await db.aiTaskV2.findUnique({ where: { key: taskKey(job) } });
        return { stage, ...(live()&&row?{taskKey:row.key}:{}), ...(live()&&!job.facts.length?{reason:'NO_ELIGIBLE_FACTS'}:{}), state: row?.state ?? 'TEMPLATE', result: row?.state === 'READY' ? row.result : null };
      }));
      res.json({ success: true, data: { key: data.key, stages } });
    } catch (e) { next(e); }
  });
  router.use('/review', requireRole('operator'), (_req,res,next) => {
    if (live() ? !permits('ai') : process.env.AI_V2_LAB_ENABLED !== 'true') return res.sendStatus(403);
    next();
  });
  router.get('/review/:id', async (req,res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.sendStatus(400);
    const video = await db.socialContent.findUnique({where:{id},include:{aiAnalysis:true}});
    if (!video?.aiAnalysis || video.platform !== 'youtube' || !video.title.trim()) return res.json({success:true,data:null});
    const key = taskKey(prepareLabels(video, configuredModel('WF03')));
    const analysisId = video.aiAnalysis.id;
    const task = await db.aiTaskV2.findUnique({where:{key}});
    const review = await db.topicReview.findFirst({where:{analysisId},orderBy:{id:'desc'}});
    const proposal = task?.state === 'READY' && task.analysisId === analysisId ? validateLabels(task.result).topic : null;
    res.json({success:true,data:{key,proposal,review,...(live()?{group:video.comparisonGroup}:{}),model:task?.model,promptVersion:task?.promptVersion}});
  });
  router.post('/review/:id', async (req,res) => {
    if (!hasTrustedOrigin(req.get('origin'),getAllowedOrigins())) return res.sendStatus(403);
    const id = Number(req.params.id);
    const {key,topic,previousId} = req.body ?? {};
    if (!Number.isSafeInteger(id) || id < 1 || typeof topic !== 'string' || !topic.trim() || topic.length > 160 ||
      /^(unknown|n\/a|chưa phân loại|không rõ|null)$/i.test(topic.trim())) return res.sendStatus(400);
    const data = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM social_contents WHERE id = ${id} FOR UPDATE`;
      const video = await tx.socialContent.findUnique({where:{id},include:{aiAnalysis:true}});
      if(live() && req.body.manual===true){
        const group=req.body.group;
        if(!video || video.aiAnalysis || video.platform!=='youtube' || !video.title.trim() ||
          typeof group!=='string'||!group.trim()||group.length>100||
          key!==taskKey(prepareLabels(video,configuredModel('WF03'))))return null;
        const channel=await tx.competitor.findFirst({where:{id:video.competitorId,...channelScope()}});
        const task=await tx.aiTaskV2.findUnique({where:{key}});
        if(!channel||(task?.leaseUntil&&task.leaseUntil>new Date())||task?.workflow!=='WF03'||!['INVALID','INSUFFICIENT','FAILED','TIMEOUT','429','503','INTERRUPTED'].includes(task.state)||task.analysisId!==null)return null;
        const review={source:'manual',originalState:task.state,topic:topic.trim(),group:group.trim(),
          reviewer:req.session.authUser!.username,reviewedAt:new Date().toISOString()};
        const updated=await tx.aiTaskV2.updateMany({where:{key,state:task.state,leaseToken:task.leaseToken},data:{state:'MANUAL_REVIEWED',result:review,leaseToken:null,leaseUntil:null}});
        if(!updated.count)return null;
        await tx.socialContent.update({where:{id},data:{comparisonGroup:review.group,comparisonGroupSource:'manual'}});
        return review;
      }
      if (!video?.aiAnalysis || video.platform !== 'youtube' || !video.title.trim() || key !== taskKey(prepareLabels(video,configuredModel('WF03')))) return null;
      const analysisId = video.aiAnalysis.id;
      const task = await tx.aiTaskV2.findUnique({where:{key}});
      if (task?.state !== 'READY' || task.analysisId !== analysisId) return null;
      const last = await tx.topicReview.findFirst({where:{analysisId},orderBy:{id:'desc'}});
      if ((last?.id ?? null) !== previousId) return null;
      if(live()){
        const group=req.body.group;
        if(typeof group!=='string'||!group.trim()||group.length>100)return null;
        await tx.socialContent.update({where:{id},data:{comparisonGroup:group.trim(),comparisonGroupSource:'manual'}});
      }
      return tx.topicReview.create({data:{analysisId,taskKey:key,topic:topic.trim(),reviewer:req.session.authUser!.username}});
    });
    if (!data) return res.status(409).json({success:false,message:'Phiên bản đã thay đổi. Hãy tải lại.'});
    res.json({success:true,data});
  });
  return router;
}
