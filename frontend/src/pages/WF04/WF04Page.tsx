import { useState } from 'react';
import { PageHeader } from '../../components/layout/PageHeader';
import { useApiResource } from '../../hooks/api/useApiResource';
import { getPerformanceV2 } from '../../services/api/analyticsV2Api';
import { DataSource, VideoLink } from '../../components/analytics/AnalyticsCommon';
import { date, fmt, reasonText } from '../../components/analytics/format';

export function WF04Page() {
  const resource = useApiResource(getPerformanceV2, []);
  const [tab, setTab] = useState('popular');
  const [competitor, setCompetitor] = useState('all');
  const [search, setSearch] = useState('');
  const rows = resource.data?.rows ?? [];
  const competitors = [...new Map(rows.map(r => [r.competitorId, r.competitorName])).entries()];
  const displayed = rows.filter(r => (competitor === 'all' || r.competitorId === Number(competitor)) && r.title.toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi')));
  const visible = displayed.filter(r => (tab === 'popular' || r.derived.multiplier === null || r.derived.multiplier >= 2)).sort((a, b) => tab === 'popular' ? (b.youtube.views ?? -1) - (a.youtube.views ?? -1) : (b.derived.multiplier ?? -1) - (a.derived.multiplier ?? -1));
  const eligible = displayed.filter(r => r.derived.multiplier !== null);
  return <div className="av2-page">
    <PageHeader title="Hiệu suất video" subtitle="Khám phá video nổi bật và kiểm tra mức vượt chuẩn từ những lần đo đã lưu." stepNumber={4} />
    <DataSource data={resource.data} />
    <section className="av2-summary" aria-label="Tổng quan hiệu suất">
      <article><span>Video có lần đo</span><strong>{fmt(displayed.filter(r => r.youtube.capturedAt).length)}</strong><small>Lượt xem tại thời điểm cập nhật</small></article>
      <article><span>Đủ mẫu đối chiếu</span><strong>{eligible.length || '—'}</strong><small>Ít nhất 5 video khác cùng nhóm và kênh</small></article>
      <article><span>Vượt chuẩn từ 2×</span><strong>{eligible.length ? fmt(eligible.filter(r => r.derived.multiplier! >= 2).length) : '—'}</strong><small>Dựa trên mốc tuổi có quan sát thực tế</small></article>
    </section>
    <section className="av2-panel">
      <div className="av2-toolbar"><div className="av2-tabs" role="tablist" aria-label="Bảng hiệu suất"><button role="tab" aria-selected={tab === 'popular'} onClick={() => setTab('popular')}>Video nổi bật</button><button role="tab" aria-selected={tab === 'outliers'} onClick={() => setTab('outliers')}>Video vượt chuẩn</button></div><button className="av2-refresh" onClick={resource.refresh} disabled={resource.loading}>{resource.loading ? 'Đang tải…' : 'Làm mới'}</button></div>
      <div className="av2-filters"><label>Tìm video<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Nhập tiêu đề video" /></label><label>Đối thủ<select value={competitor} onChange={e => setCompetitor(e.target.value)}><option value="all">Tất cả đối thủ</option>{competitors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label></div>
      <p className="av2-explainer">{tab === 'popular' ? 'Thứ tự theo lượt xem YouTube mới nhất đã quan sát. Mỗi video có thời điểm đo riêng.' : 'Mức vượt chuẩn là lượt xem tại mốc 24/48/72 giờ chia trung vị cùng mốc của các video khác. Chỉ dùng lần đo trong ±1 giờ, cùng kênh và nhóm đã xác nhận.'}</p>
      {resource.error ? <div className="av2-error" role="alert">{resource.error}<button onClick={resource.refresh}>Thử lại</button></div> : resource.loading && !resource.data ? <p className="av2-empty">Đang tải hiệu suất…</p> : <div className="av2-scroll"><table><caption className="av2-sr">{tab === 'popular' ? 'Video nổi bật' : 'Video vượt chuẩn'}</caption><thead><tr><th>Video / đối thủ</th><th>Lượt xem công khai<br /><small>YouTube</small></th><th>Tương tác<br /><small>Ứng dụng tính</small></th><th>Nhóm và mẫu đối chiếu</th><th>Mốc đo / trung vị</th><th>Vượt chuẩn<br /><small>Ứng dụng tính</small></th><th>Cập nhật / căn cứ</th></tr></thead><tbody>{visible.map(r => <tr key={r.id}>
        <td><VideoLink title={r.title} url={r.url} /><span className="av2-muted">{r.competitorName}</span></td>
        <td className="av2-number">{fmt(r.youtube.views)}</td>
        <td>{r.derived.engagementPercent === null ? 'Không tính được' : `${fmt(r.derived.engagementPercent, 2)}%`}<span className="av2-muted">(Thích + bình luận) / lượt xem</span></td>
        <td>{r.derived.comparisonGroup ?? 'Chưa xác nhận nhóm'}<span className="av2-muted">{r.derived.sampleSize} video đối chiếu · tối thiểu {r.derived.minimumSample}</span></td>
        <td>{r.derived.checkpointHours ? <>{r.derived.checkpointHours} giờ ± {r.derived.toleranceHours} giờ<span className="av2-muted">{fmt(r.derived.targetViews)} / trung vị {fmt(r.derived.median)}</span><span className="av2-muted">Đo tại {date(r.derived.targetCapturedAt)}</span></> : 'Chưa có mốc đo'}</td>
        <td>{r.derived.multiplier === null ? <span className="av2-muted">Chưa đủ dữ liệu</span> : <strong className={r.derived.multiplier >= 2 ? 'av2-score' : ''}>{fmt(r.derived.multiplier, 2)}×</strong>}</td>
        <td><time>{date(r.youtube.capturedAt)}</time><span className="av2-muted">{r.derived.reason ? reasonText[r.derived.reason] : `${r.derived.sampleSize} video khác cùng kênh và nhóm, so ở mốc ${r.derived.checkpointHours} giờ.`}</span></td>
      </tr>)}</tbody></table>{visible.length === 0 && <p className="av2-empty">Không có video phù hợp bộ lọc.</p>}</div>}
    </section>
  </div>;
}
