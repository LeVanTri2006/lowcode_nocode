import type { AnalyticsVideo, MetricObservation } from './analytics-v2';
export function demoVideos(): AnalyticsVideo[] {
  const publishedAt = new Date('2026-12-01T00:00:00Z');
  const metric = (id: number, hours: number, views: number, extra: Partial<MetricObservation> = {}): MetricObservation => ({ id, capturedAt: new Date(publishedAt.getTime() + hours * 3600000), views, likes: 100, comments: 12, viewsMissing: false, likesMissing: false, commentsMissing: false, ...extra });
  const videos = [30000, 8000, 9000, 10000, 11000, 12000].map((views, i): AnalyticsVideo => ({
    id: i + 1, competitorId: 1, competitor: { name: 'Kênh Công nghệ mẫu' }, platform: 'youtube',
    title: ['Điện thoại tầm trung sau 30 ngày sử dụng', 'So sánh camera trong điều kiện thiếu sáng', 'Laptop gọn nhẹ cho công việc', 'Thử pin một ngày làm việc', 'Tai nghe chống ồn trong quán cà phê', 'Góc làm việc tiết kiệm diện tích'][i],
    url: `https://www.youtube.com/watch?v=DEMO${String(i).padStart(7, '0')}`, publishedAt,
    comparisonGroup: 'Đánh giá công nghệ · nhóm xác nhận', comparisonGroupSource: 'manual',
    socialMetrics: i === 0 ? [metric(1, 46, 15000), metric(2, 47, 20000), metric(3, 48, views)] : [metric(i * 10, 47, Math.floor(views / 2)), metric(i * 10 + 1, 48, views, i === 1 ? { comments: 0, commentsMissing: true } : {})],
  }));
  videos.push({ id: 7, competitorId: 2, competitor: { name: 'Kênh tham khảo mẫu' }, title: 'Video mới chưa đủ lịch sử', platform: 'youtube', url: 'https://www.youtube.com/watch?v=DEMO0000007', publishedAt, socialMetrics: [metric(70, 96, 4000)] });
  return videos;
}
