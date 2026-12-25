import type { AnalyticsContext } from '../../services/api/analyticsV2Api';
import './AnalyticsV2.css';
export function DataSource({ data }: { data: AnalyticsContext | null }) {
  if (!data) return null;
  return <div className="av2-source" role="status"><strong>{data.source === 'synthetic' ? 'Dữ liệu mô phỏng' : 'Dữ liệu YouTube đã ghi nhận'}</strong><span>{data.source === 'synthetic' ? 'Lượt xem công khai và video đều là ví dụ. Chỉ số do ứng dụng tính.' : data.derivedMetricsAllowed ? data.derivedLabel : 'Chỉ số do ứng dụng tính đang khóa trong khi chờ xác nhận quyền sử dụng và lưu trữ.'}</span></div>;
}
export function VideoLink({ title, url }: { title: string; url: string }) {
  if (!/^https:\/\/(www\.)?youtube\.com\/watch\?/.test(url)) return <span className="av2-video">{title}</span>;
  return <a className="av2-video" href={url} target="_blank" rel="noopener noreferrer">{title}<span aria-hidden="true"> ↗</span></a>;
}
