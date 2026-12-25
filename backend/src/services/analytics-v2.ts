// Pure analytics. This module never fetches data or calls an AI service.
export interface MetricObservation {
  id: number;
  capturedAt: Date | string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  viewsMissing?: boolean;
  likesMissing?: boolean;
  commentsMissing?: boolean;
}
export interface AnalyticsVideo {
  id: number;
  competitorId: number;
  platform: string;
  title: string;
  url: string;
  publishedAt: Date | string;
  comparisonGroup?: string | null;
  comparisonGroupSource?: string | null;
  competitor?: { name: string } | null;
  socialMetrics: MetricObservation[];
}
export interface AlertThresholds {
  minAbsolute: number;
  minPercent: number;
  accelerationRatio: number;
  highPercent: number;
}
export const defaultThresholds: AlertThresholds = { minAbsolute: 50, minPercent: 10, accelerationRatio: 1.5, highPercent: 100 };
export type Counter = 'views' | 'likes' | 'comments';
export const counters: Counter[] = ['views', 'likes', 'comments'];
const time = (value: Date | string) => new Date(value).getTime();
function observations(video: AnalyticsVideo) {
  const order = (m: MetricObservation) => Number.isFinite(time(m.capturedAt)) ? time(m.capturedAt) : Infinity;
  return [...video.socialMetrics].sort((a, b) => order(b) - order(a) || b.id - a.id);
}
export function observed(metric: MetricObservation | undefined, field: Counter): number | null {
  if (!metric || metric[`${field}Missing`] === true) return null;
  const value = metric[field];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function videoInfo(video: AnalyticsVideo) {
  return { id: video.id, competitorId: video.competitorId, competitorName: video.competitor?.name ?? `Đối thủ #${video.competitorId}`, platform: video.platform, title: video.title, url: video.url, publishedAt: new Date(video.publishedAt).toISOString() };
}
function interval(previous: MetricObservation | undefined, latest: MetricObservation | undefined, field: Counter, allowed: boolean, publishedAt: Date | string) {
  const before = observed(previous, field);
  const after = observed(latest, field);
  const elapsed = previous && latest ? (time(latest.capturedAt) - time(previous.capturedAt)) / 3600000 : null;
  let reason: string | null = null;
  if (!allowed) reason = 'POLICY_NOT_CONFIRMED';
  else if (!previous || !latest) reason = 'INSUFFICIENT_HISTORY';
  else if (!Number.isFinite(time(publishedAt)) || time(previous.capturedAt) < time(publishedAt) || time(latest.capturedAt) < time(publishedAt)) reason = 'INVALID_OBSERVATION_TIME';
  else if (before === null || after === null) reason = 'MISSING_COUNTER';
  else if (elapsed === null || !Number.isFinite(elapsed) || elapsed <= 0) reason = 'INVALID_INTERVAL';
  const delta = reason === null ? after! - before! : null;
  return { before, after, previousId: previous?.id ?? null, latestId: latest?.id ?? null, from: previous?.capturedAt ?? null, to: latest?.capturedAt ?? null, hours: allowed && elapsed !== null && Number.isFinite(elapsed) ? elapsed : null, delta, percent: delta !== null && before! > 0 ? delta / before! * 100 : null, perHour: delta !== null ? delta / elapsed! : null, reason, percentReason: reason ?? (before === 0 ? 'ZERO_BASELINE' : null), counterDecreased: delta !== null && delta < 0 };
}
export function monitorVideo(video: AnalyticsVideo, thresholds: AlertThresholds = defaultThresholds, allowed = true) {
  const ordered = observations(video);
  const [latest, previous, earlier] = ordered.map((point, i) => {
    if (i >= 3) return point;
    const copy = { ...point };
    for (const field of counters) {
      if (ordered.some(other => time(other.capturedAt) === time(point.capturedAt) && observed(other, field) !== observed(point, field))) copy[field] = null;
    }
    return copy;
  });
  const signals = {
    views: interval(previous, latest, 'views', allowed, video.publishedAt),
    likes: interval(previous, latest, 'likes', allowed, video.publishedAt),
    comments: interval(previous, latest, 'comments', allowed, video.publishedAt),
  };
  const prior = interval(earlier, previous, 'views', allowed, video.publishedAt);
  const current = signals.views;
  const ratio = prior.perHour !== null && prior.perHour > 0 && current.perHour !== null && current.perHour >= 0 ? current.perHour / prior.perHour : null;
  const acceleration = { ratio, previousPerHour: prior.perHour, currentPerHour: current.perHour, reason: ratio === null ? current.reason ?? prior.reason ?? 'NON_POSITIVE_PREVIOUS_SPEED' : null };
  const alerts: { signal: string; severity: string; fromMetricId: number; toMetricId: number; evidence: unknown }[] = [];
  for (const field of counters) {
    const s = signals[field];
    if (s.delta !== null && s.delta > 0 && s.delta >= thresholds.minAbsolute && s.percent !== null && s.percent >= thresholds.minPercent) {
      alerts.push({ signal: `${field}_growth`, severity: s.percent >= thresholds.highPercent ? 'high' : 'medium', fromMetricId: previous!.id, toMetricId: latest!.id, evidence: s });
    }
  }
  if (ratio !== null && ratio >= thresholds.accelerationRatio && current.delta! > 0 && current.delta! >= thresholds.minAbsolute) {
    alerts.push({ signal: 'views_acceleration', severity: 'high', fromMetricId: previous!.id, toMetricId: latest!.id, evidence: { ...current, ...acceleration, earlierMetricId: earlier!.id, earlierCapturedAt: earlier!.capturedAt } });
  }
  return { ...videoInfo(video), observedAt: latest?.capturedAt ?? null, observationCount: video.socialMetrics.length, signals, acceleration, alerts, thresholds };
}
const checkpoints = [72, 48, 24];
const toleranceHours = 1;
const minimumSample = 5;
function confirmedGroup(video: AnalyticsVideo) {
  return Boolean(video.comparisonGroup?.trim()) && ['manual', 'owner_confirmed'].includes(video.comparisonGroupSource ?? '');
}
function atAge(video: AnalyticsVideo, hours: number) {
  const eligible = video.socialMetrics.filter(m => observed(m, 'views') !== null && Math.abs((time(m.capturedAt) - time(video.publishedAt)) / 3600000 - hours) <= toleranceHours);
  // Multiple conflicting observations at one timestamp cannot establish an unambiguous checkpoint.
  const unique = eligible.filter(m => !eligible.some(other => other.id !== m.id && time(other.capturedAt) === time(m.capturedAt) && other.views !== m.views));
  return unique.sort((a, b) => Math.abs((time(a.capturedAt) - time(video.publishedAt)) / 3600000 - hours) - Math.abs((time(b.capturedAt) - time(video.publishedAt)) / 3600000 - hours) || a.id - b.id)[0];
}
export function performanceRows(videos: AnalyticsVideo[], allowed = true) {
  videos = [...new Map(videos.map(v => [v.id, v])).values()];
  return videos.map(video => {
    const latest = observations(video)[0];
    const views = observed(latest, 'views'), likes = observed(latest, 'likes'), comments = observed(latest, 'comments');
    const engagementPercent = allowed && latest && Number.isFinite(time(latest.capturedAt)) && time(latest.capturedAt) >= time(video.publishedAt) && views !== null && views > 0 && likes !== null && comments !== null ? (likes + comments) / views * 100 : null;
    let checkpointHours: number | null = null;
    let target: MetricObservation | undefined;
    let samples: { videoId: number; metricId: number; views: number; capturedAt: Date | string; ageHours: number }[] = [];
    if (allowed && confirmedGroup(video)) {
      for (const hours of checkpoints) {
        const found = atAge(video, hours);
        if (found) { checkpointHours = hours; target = found; break; }
      }
      if (target) {
        samples = videos.filter(peer => peer.id !== video.id && peer.competitorId === video.competitorId && peer.platform === video.platform && confirmedGroup(peer) && peer.comparisonGroup === video.comparisonGroup && Math.abs(time(peer.publishedAt) - time(video.publishedAt)) <= 90 * 86400000).flatMap(peer => {
          const m = atAge(peer, checkpointHours!);
          return m ? [{ videoId: peer.id, metricId: m.id, views: m.views!, capturedAt: m.capturedAt, ageHours: (time(m.capturedAt) - time(peer.publishedAt)) / 3600000 }] : [];
        });
      }
    }
    const values = samples.map(s => s.views).sort((a, b) => a - b);
    const median = values.length >= minimumSample ? values.length % 2 ? values[Math.floor(values.length / 2)] : (values[values.length / 2 - 1] + values[values.length / 2]) / 2 : null;
    const multiplier = target && median !== null && median > 0 ? target.views! / median : null;
    const reason = !allowed ? 'POLICY_NOT_CONFIRMED' : !confirmedGroup(video) ? 'UNCONFIRMED_GROUP' : !target ? 'NO_OBSERVED_CHECKPOINT' : median === null ? 'INSUFFICIENT_SAMPLE' : median <= 0 ? 'ZERO_BASELINE' : null;
    return {
      ...videoInfo(video),
      youtube: { views, likes, comments, capturedAt: latest?.capturedAt ?? null },
      derived: { engagementPercent, multiplier, median, checkpointHours, targetMetricId: target?.id ?? null, targetViews: target ? observed(target, 'views') : null, targetCapturedAt: target?.capturedAt ?? null, sampleSize: samples.length, minimumSample, sampleIds: samples.map(s => s.videoId), samples, comparisonGroup: video.comparisonGroup ?? null, groupSource: video.comparisonGroupSource ?? null, toleranceHours, reason },
    };
  });
}
export type PerformanceRow = ReturnType<typeof performanceRows>[number];
export type MonitorRow = ReturnType<typeof monitorVideo>;
