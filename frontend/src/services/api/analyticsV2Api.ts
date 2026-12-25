import { apiRequest } from './client';
import type { PerformanceRow, MonitorRow, AlertThresholds } from '../../../../backend/src/services/analytics-v2';
export type { PerformanceRow, MonitorRow, AlertThresholds };
export interface AnalyticsContext { source: 'synthetic' | 'youtube'; derivedMetricsAllowed: boolean; derivedLabel: string }
export type PerformanceResponse = AnalyticsContext & { rows: PerformanceRow[] };
export type MonitoringResponse = AnalyticsContext & { rows: MonitorRow[]; thresholds: AlertThresholds };
export const getPerformanceV2 = (signal?: AbortSignal) => apiRequest<PerformanceResponse>('/api/analytics-v2/performance', { signal });
export const getMonitoringV2 = (thresholds?: { minAbsolute: number; minPercent: number }, signal?: AbortSignal) => {
  const query = thresholds ? `?minAbsolute=${thresholds.minAbsolute}&minPercent=${thresholds.minPercent}` : '';
  return apiRequest<MonitoringResponse>(`/api/analytics-v2/monitoring${query}`, { signal });
};

export interface StoredAnalyticsAlert {
  id: number; signal: string; severity: string; fromMetricId: number; toMetricId: number; createdAt: string;
  socialContent: { competitorId: number; title: string; url: string };
  evidence: { before?: number | null; after?: number | null; hours?: number | null; from?: string | null; to?: string | null };
}
export const getStoredAlertsV2 = (signal?: AbortSignal) => apiRequest<AnalyticsContext & { rows: StoredAnalyticsAlert[] }>('/api/analytics-v2/alerts', { signal });
