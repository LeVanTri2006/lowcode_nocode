import {live,permits,multiChannel} from '../services/live-v2';
import { createHash } from 'node:crypto';
import type { PrismaClient, Prisma } from '@prisma/client';

type Task = { kind: 'channel' | 'playlist' | 'details'; channel: number; ids?: string[]; playlist?: string; pageToken?: string; remaining?: number; seen?: string[] };
type State = { tasks: Task[]; revision: number; channels: Record<string, string>; competitorId?: number; failedChannels?: number[] };
type Stats = { created: number; existing: number; metrics: number; invalid: number; unavailable: number; requests: number };
export class CollectionError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const initialStats = (): Stats => ({ created: 0, existing: 0, metrics: 0, invalid: 0, unavailable: 0, requests: 0 });
function batchId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(value)) throw new CollectionError('batchId must be 8–100 safe characters');
  return value;
}
function chunks(ids: string[]): string[][] {
  return Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50));
}
function counter(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (!/^\d+$/.test(String(value))) throw new CollectionError('Invalid counter');
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result > 2147483647) throw new CollectionError('Counter exceeds supported Int32 range');
  return result;
}
export function validateWf02(video: any, channelId: string) {
  const errors: string[] = [];
  if (!/^[A-Za-z0-9_-]{11}$/.test(video?.id ?? '')) errors.push('invalid video ID');
  if (video?.snippet?.channelId !== channelId) errors.push('channel mismatch');
  if (!String(video?.snippet?.title ?? '').trim()) errors.push('missing title');
  if (!video?.snippet?.publishedAt || !Number.isFinite(Date.parse(video.snippet.publishedAt))) errors.push('invalid publishedAt');
  return { processing_status: errors.length ? 'ignored_invalid' : 'valid', errors };
}
export function nextMeasurement(publishedAt: Date, observedAt: Date): Date {
  if(multiChannel())return new Date(observedAt.getTime()+3*3600000);
  const days = (observedAt.getTime() - publishedAt.getTime()) / 86400000;
  return new Date(observedAt.getTime() + (days <= 3 ? 3 : days <= 7 ? 6 : 24) * 3600000);
}
export function collectionService(database: PrismaClient) {
  async function locked<T>(id: string, work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return database.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      return work(tx);
    }, { timeout: 30000 });
  }
  async function begin(input: any) {
    if (!input || typeof input !== 'object') throw new CollectionError('Collection configuration required');
    const id = batchId(input.batchId);
    const mode = input.mode ?? 'initial';
    const limit = input.limit ?? 120;
    if (!['initial', 'refresh'].includes(mode) || !Number.isInteger(limit) || limit < 1 || limit > 10000) throw new CollectionError('Invalid mode or limit');
    const competitorId = input.competitorId;
    const all=multiChannel()&&competitorId===0;
    if (!all&&(!Number.isInteger(competitorId) || competitorId <= 0)) throw new CollectionError('One positive competitorId is required');
    return locked(id, async tx => {
      if(live()){
        if(!permits('raw')||limit!==5||mode!=='refresh')throw new CollectionError('LIVE_SCOPE',403);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(50420)`;
      }
      const existing = await tx.collectionRun.findUnique({ where: { id } });
      if (existing) {
        if (existing.mode !== mode || existing.limit !== limit || (existing.state as unknown as State).competitorId !== competitorId) throw new CollectionError('Batch configuration conflict', 409);
        if (existing.status.startsWith('PAUSED')) return tx.collectionRun.update({ where: { id }, data: { status: 'RUNNING' } });
        return existing;
      }
      const competitors = await tx.competitor.findMany({ where: { platform: 'youtube', id: all?undefined:competitorId }, orderBy: { id: 'asc' } });
      if (!competitors.length) throw new CollectionError('YouTube competitor not found', 404);
      if(live()){
        if(competitors.some(c=>!/^UC[\w-]{22}$/.test(c.channelId))||(!multiChannel()&&(competitors.length!==1||competitors[0].channelId!==process.env.LIVE_CHANNEL)))throw new CollectionError('LIVE_CHANNEL',403);
        if(await tx.collectionRun.count({where:{status:'RUNNING'}}))throw new CollectionError('BATCH_RUNNING',409);
      }
      const tasks: Task[] = [];
      const channels: Record<string, string> = {};
      for (const c of competitors) {
        channels[c.id] = c.channelId;
        if(!live()||!(await tx.socialContent.count({where:{competitorId:c.id}})))tasks.push(c.uploadsPlaylistId ? { kind: 'playlist', channel: c.id, playlist: c.uploadsPlaylistId, remaining: limit, seen: [] } : { kind: 'channel', channel: c.id });
        if (mode === 'refresh') {
          const due = await tx.socialContent.findMany({ where: { competitorId: c.id, OR: [{ nextMetricAt: null }, { nextMetricAt: { lte: new Date() } }] }, select: { contentId: true }, orderBy: { id: 'asc' } });
          tasks.push(...chunks(due.map(v => v.contentId)).map(ids => ({ kind: 'details' as const, channel: c.id, ids })));
        }
      }
      return tx.collectionRun.create({ data: { id, mode, limit, status: tasks.length ? 'RUNNING' : 'COMPLETED', state: { tasks, revision: 0, channels, competitorId }, stats: initialStats() } });
    });
  }
  async function next(id: string) {
    const run = await database.collectionRun.findUnique({ where: { id } });
    if (!run) throw new CollectionError('Batch not found', 404);
    const state = run.state as unknown as State;
    const task = state.tasks[0];
    if(live()&&run.status!=='RUNNING')return {done:true,run};
    if (!task) return { done: true, run };
    const url = new URL(`https://www.googleapis.com/youtube/v3/${task.kind === 'channel' ? 'channels' : task.kind === 'playlist' ? 'playlistItems' : 'videos'}`);
    url.searchParams.set('part', task.kind === 'channel' ? 'contentDetails' : task.kind === 'playlist' ? 'contentDetails' : 'snippet,statistics,contentDetails');
    if (task.kind === 'channel') url.searchParams.set('id', state.channels[task.channel]);
    if (task.kind === 'playlist') {
      url.searchParams.set('playlistId', task.playlist!);
      url.searchParams.set('maxResults', String(Math.min(50, task.remaining!)));
      if (task.pageToken) url.searchParams.set('pageToken', task.pageToken);
    }
    if (task.kind === 'details') url.searchParams.set('id', task.ids!.join(','));
    return { done: false, channelId:state.channels[task.channel], batchId: id, revision: state.revision, taskKey: createHash('sha256').update(JSON.stringify(task)).digest('hex'), url: url.toString() };
  }
  async function consume(id: string, input: any) {
    if (!input || typeof input !== 'object') throw new CollectionError('Collection result required');
    return locked(id, async tx => {
      const run = await tx.collectionRun.findUnique({ where: { id } });
      if (!run) throw new CollectionError('Batch not found', 404);
      const state = run.state as unknown as State;
      if(run.status==='INTERRUPTED')throw new CollectionError('Interrupted batch',409);
      if (!Number.isInteger(input.revision)) throw new CollectionError('Missing revision');
      // Duplicate worker results cannot advance a newer checkpoint.
      if (input.revision < state.revision) return { replay: true, run };
      const task = state.tasks[0];
      if (!task || input.revision !== state.revision || input.taskKey !== createHash('sha256').update(JSON.stringify(task)).digest('hex')) throw new CollectionError('Checkpoint conflict', 409);
      const stats = run.stats as unknown as Stats;
      if (!Array.isArray(input.response?.items)) throw new CollectionError('Malformed YouTube response');
      const observedAt = new Date(input.observedAt);
      if (!Number.isFinite(observedAt.getTime()) || observedAt.getTime() > Date.now() + 60000) throw new CollectionError('Invalid observation time');
      const items = input.response.items;
      const issuesBefore = stats.invalid + stats.unavailable;
      const follow: Task[] = [];
      const outcomes: any[] = [];
      if (task.kind === 'channel') {
        const channel = items.find((v: any) => v.id === state.channels[task.channel]);
        const playlist = channel?.contentDetails?.relatedPlaylists?.uploads;
        if (typeof playlist !== 'string' || !playlist) stats.unavailable++;
        else {
          await tx.competitor.update({ where: { id: task.channel }, data: { uploadsPlaylistId: playlist } });
          follow.push({ kind: 'playlist', channel: task.channel, playlist, remaining: run.limit, seen: [] });
        }
      } else if (task.kind === 'playlist') {
        const ids = [...new Set<string>(items.map((v: any) => v.contentDetails?.videoId).filter((v: any) => typeof v === 'string' && /^[A-Za-z0-9_-]{11}$/.test(v)))].slice(0, task.remaining);
        let selected = ids;
        if (run.mode === 'refresh') {
          const stored = await tx.socialContent.findMany({ where: { platform: 'youtube', contentId: { in: ids } }, select: { contentId: true, nextMetricAt: true } });
          const notDue = new Set(stored.filter(v => v.nextMetricAt && v.nextMetricAt > observedAt).map(v => v.contentId));
          selected = ids.filter(id => !notDue.has(id));
        }
        follow.push(...chunks(selected).map(ids => ({ kind: 'details' as const, channel: task.channel, ids })));
        const pageToken = input.response.nextPageToken;
        if (!live() && pageToken && items.length && task.remaining! > items.length) {
          if (typeof pageToken !== 'string' || task.seen?.includes(pageToken) || pageToken === task.pageToken) throw new CollectionError('Repeated pagination token');
          follow.push({ ...task, remaining: task.remaining! - items.length, pageToken, seen: [...(task.seen ?? []), pageToken] });
        }
      } else {
        const returned = new Set(items.map((v: any) => v.id));
        stats.unavailable += task.ids!.filter(id => !returned.has(id)).length;
        for (const v of items) {
          const validation = validateWf02(v, state.channels[task.channel]);
          if (!task.ids!.includes(v.id) || validation.processing_status === 'ignored_invalid') { stats.invalid++; outcomes.push({ content_id: v?.id, ...validation }); continue; }
          let views: number | null, likes: number | null, comments: number | null;
          try { views = counter(v.statistics?.viewCount); likes = counter(v.statistics?.likeCount); comments = counter(v.statistics?.commentCount); }
          catch { stats.invalid++; outcomes.push({ content_id: v.id, processing_status: 'ignored_invalid', errors: ['Invalid statistics'] }); continue; }
          const key = { platform: 'youtube', contentId: v.id };
          const old = await tx.socialContent.findUnique({ where: { platform_contentId: key } });
          if (old && old.competitorId !== task.channel) { stats.invalid++; continue; }
          const publishedAt = new Date(v.snippet.publishedAt);
          const metadata = { title: String(v.snippet.title).trim(), description: String(v.snippet.description ?? '').trim(), url: `https://www.youtube.com/watch?v=${v.id}`, publishedAt, durationIso: v.contentDetails?.duration ?? null, thumbnailUrl: v.snippet.thumbnails?.medium?.url ?? null, liveBroadcastContent: v.snippet.liveBroadcastContent ?? null, metadataUpdatedAt: observedAt };
          const content = await tx.socialContent.upsert({ where: { platform_contentId: key }, create: { ...key, competitorId: task.channel, ...metadata }, update: metadata });
          const processing_status = old ? 'ignored_duplicate' : 'saved_new';
          // WF02 status gates metric writes. Missing counters stay distinguishable via flags.
          outcomes.push({ content_id: v.id, social_content_id: content.id, processing_status });
          const result = await tx.socialMetric.createMany({ data: [{ socialContentId: content.id, batchId: id, capturedAt: observedAt, views: views ?? 0, likes: likes ?? 0, comments: comments ?? 0, viewsMissing: views === null, likesMissing: likes === null, commentsMissing: comments === null }], skipDuplicates: true });
          if (result.count) {
            stats[old ? 'existing' : 'created']++;
            stats.metrics++;
            await tx.socialContent.update({ where: { id: content.id }, data: { nextMetricAt: nextMeasurement(publishedAt, observedAt) } });
          }
        }
      }
      if (stats.invalid + stats.unavailable > issuesBefore) state.failedChannels = [...new Set([...(state.failedChannels ?? []), task.channel])];
      state.tasks.shift();
      state.tasks.unshift(...follow);
      state.revision++;
      stats.requests++;
      const status = state.tasks.length ? 'RUNNING' : stats.invalid || stats.unavailable ? 'PARTIAL' : 'COMPLETED';
      if (!state.tasks.length) await tx.competitor.updateMany({ where: { id: { in: Object.keys(state.channels).map(Number).filter(id => !state.failedChannels?.includes(id)) } }, data: { lastCollectedAt: new Date() } });
      const saved = await tx.collectionRun.update({ where: { id }, data: { state: state as any, stats: stats as any, status } });
      return { outcomes, run: saved };
    });
  }
  return { begin, next, consume };
}
