import { useState } from 'react';
import { PageHeader } from '../../components/layout/PageHeader';
import { useApiResource } from '../../hooks/api/useApiResource';
import { getMonitoringV2, getStoredAlertsV2 } from '../../services/api/analyticsV2Api';
import { DataSource, VideoLink } from '../../components/analytics/AnalyticsCommon';
import { date, fmt, reasonText } from '../../components/analytics/format';

type Field = 'views' | 'likes' | 'comments';
const fieldNames = { views: 'Lượt xem công khai', likes: 'Lượt thích', comments: 'Bình luận' };
const signalNames: Record<string, string> = { views_growth: 'Tăng lượt xem', likes_growth: 'Tăng lượt thích', comments_growth: 'Tăng bình luận', views_acceleration: 'Lượt xem đang tăng tốc' };
export function WF05Page() {
  const stored = useApiResource(getStoredAlertsV2, []);
  const [applied, setApplied] = useState({ minAbsolute: 50, minPercent: 10 });
  const [minAbsolute, setMinAbsolute] = useState('50'), [minPercent, setMinPercent] = useState('10');
  const resource = useApiResource(signal => getMonitoringV2(applied, signal), [applied.minAbsolute, applied.minPercent]);
  const [field, setField] = useState<Field>('views');
  const [competitor, setCompetitor] = useState('all');
  const [formError, setFormError] = useState('');
  const rows = resource.data?.rows ?? [];
  const competitors = [...new Map(rows.map(r => [r.competitorId, r.competitorName])).entries()];
  const displayed = rows.filter(r => competitor === 'all' || r.competitorId === Number(competitor));
  const alerts = displayed.flatMap(row => row.alerts.map(alert => ({ ...alert, row })));
  const saved = (stored.data?.rows ?? []).filter(a => competitor === 'all' || a.socialContent.competitorId === Number(competitor));
  const apply = () => {
    const a = Number(minAbsolute), p = Number(minPercent);
    if (!minAbsolute.trim() || !minPercent.trim() || !Number.isFinite(a) || !Number.isFinite(p) || a < 0 || p < 0 || a > 1000000 || p > 1000000) { setFormError('Nhập ngưỡng từ 0 đến 1.000.000.'); return; }
    setFormError(''); setApplied({ minAbsolute: a, minPercent: p }); resource.refresh();
  };
  return <div className="av2-page">
    <PageHeader title="Giám sát tăng trưởng" subtitle="Đối chiếu các lần đo, theo dõi tốc độ thực tế và kiểm tra tín hiệu cảnh báo." stepNumber={5} />
    <DataSource data={resource.data} />
    <section className="av2-summary"><article><span>Video đang theo dõi</span><strong>{displayed.length}</strong><small>Theo bộ lọc đối thủ</small></article><article><span>Đủ hai lần đo {fieldNames[field].toLowerCase()}</span><strong>{displayed.filter(r => r.signals[field].delta !== null).length}</strong><small>Có số đo và thời điểm hợp lệ</small></article><article><span>Tín hiệu đạt ngưỡng</span><strong>{displayed.some(r => Object.values(r.signals).some(s => s.percent !== null)) ? alerts.length : '—'}</strong><small>Đề xuất từ dữ liệu đang xem</small></article></section>
    <section className="av2-panel">
      <div className="av2-toolbar"><h2>Các lần đo và mức thay đổi</h2><button className="av2-refresh" onClick={() => { resource.refresh(); stored.refresh(); }} disabled={resource.loading}>{resource.loading ? 'Đang tải…' : 'Làm mới'}</button></div>
      <div className="av2-filters"><label>Chỉ số<select value={field} onChange={e => setField(e.target.value as Field)}>{Object.entries(fieldNames).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label><label>Đối thủ<select value={competitor} onChange={e => setCompetitor(e.target.value)}><option value="all">Tất cả đối thủ</option>{competitors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label></div>
      <p className="av2-explainer">Hai số đo liên tiếp xác định mức thay đổi và tốc độ theo giờ. Tăng tốc cần ba lần đo hợp lệ. Số đo giảm được hiển thị để đối chiếu, không tạo cảnh báo tăng trưởng.</p>
      {resource.error ? <div className="av2-error" role="alert">{resource.error}<button onClick={() => { resource.refresh(); stored.refresh(); }}>Thử lại</button></div> : resource.loading && !resource.data ? <p className="av2-empty">Đang tải giám sát…</p> : <div className="av2-scroll"><table><thead><tr><th>Video / đối thủ</th><th>Trước → sau<br /><small>YouTube</small></th><th>Khoảng đo</th><th>Thay đổi<br /><small>Hệ thống tính</small></th><th>Tốc độ / giờ<br /><small>Hệ thống tính</small></th><th>Tăng tốc lượt xem</th><th>Trạng thái</th></tr></thead><tbody>{displayed.map(r => {
        const s = r.signals[field];
        return <tr key={r.id}><td><VideoLink title={r.title} url={r.url} /><span className="av2-muted">{r.competitorName}</span></td><td className="av2-number">{fmt(s.before)} → {fmt(s.after)}</td><td>{s.hours !== null && s.hours > 0 ? `${fmt(s.hours, 2)} giờ` : 'Không tính được'}<span className="av2-muted">{date(s.from)}<br />{date(s.to)}</span></td><td><strong>{s.delta !== null && s.delta > 0 ? '+' : ''}{fmt(s.delta)}</strong><span className="av2-muted">{s.percent === null ? (s.percentReason ? reasonText[s.percentReason] : 'Không tính được') : `${s.percent > 0 ? '+' : ''}${fmt(s.percent, 2)}%`}</span></td><td>{fmt(s.perHour, 2)}</td><td>{r.acceleration.ratio === null ? <span className="av2-muted">Chưa đủ dữ liệu</span> : <>{fmt(r.acceleration.ratio, 2)}×<span className="av2-muted">{fmt(r.acceleration.previousPerHour, 2)} → {fmt(r.acceleration.currentPerHour, 2)} lượt xem/giờ</span></>}</td><td>{s.reason ? <span className="av2-muted">{reasonText[s.reason]}</span> : s.counterDecreased ? <span className="av2-warning">Số đo giảm · cần đối chiếu</span> : <span className="av2-ok">Đã đối chiếu số đo</span>}</td></tr>;
      })}</tbody></table>{displayed.length === 0 && <p className="av2-empty">Chưa có video phù hợp.</p>}</div>}
    </section>
    <section className="av2-panel"><div className="av2-toolbar"><h2>Tín hiệu cảnh báo theo ngưỡng</h2><span className="av2-muted">Xem trước · chưa lưu cảnh báo</span></div>
      <form className="av2-filters" onSubmit={e => { e.preventDefault(); apply(); }}><label>Mức tăng tối thiểu<input type="number" min="0" max="1000000" value={minAbsolute} onChange={e => setMinAbsolute(e.target.value)} /></label><label>Tỷ lệ tăng tối thiểu (%)<input type="number" min="0" max="1000000" step="0.1" value={minPercent} onChange={e => setMinPercent(e.target.value)} /></label><button className="av2-refresh" type="submit">Áp dụng ngưỡng</button></form>
      {formError && <p className="av2-error" role="alert">{formError}</p>}
      <p className="av2-explainer">Cảnh báo tăng trưởng cần đạt cả hai ngưỡng. Tăng tốc cần tỷ số ít nhất {fmt(resource.data?.thresholds.accelerationRatio ?? 1.5, 2)}× và mức tăng tuyệt đối đã chọn.</p>
      <div className="av2-alerts">{alerts.map(a => <article key={`${a.row.id}-${a.signal}`}><span className={a.severity === 'high' ? 'av2-severity-high' : 'av2-severity-medium'}>{a.severity === 'high' ? 'Cao' : 'Vừa'}</span><h3>{signalNames[a.signal] ?? a.signal}</h3><VideoLink title={a.row.title} url={a.row.url} /><p>{a.row.competitorName} · lần đo #{a.fromMetricId} → #{a.toMetricId}</p><p>{fmt(a.row.signals[a.signal.startsWith('likes') ? 'likes' : a.signal.startsWith('comments') ? 'comments' : 'views'].before)} → {fmt(a.row.signals[a.signal.startsWith('likes') ? 'likes' : a.signal.startsWith('comments') ? 'comments' : 'views'].after)} · {fmt(a.row.signals.views.hours, 2)} giờ</p></article>)}</div>
      {alerts.length === 0 && <p className="av2-empty">Chưa có tín hiệu đạt ngưỡng với dữ liệu hợp lệ.</p>}
    </section>
    <section className="av2-panel"><div className="av2-toolbar"><h2>Cảnh báo đã lưu</h2><span className="av2-muted">Tối đa 200 cảnh báo gần nhất</span></div>
      {stored.error ? <p className="av2-error" role="alert">{stored.error}</p> : stored.loading ? <p className="av2-empty">Đang tải cảnh báo…</p> : !saved.length ? <p className="av2-empty">Chưa có cảnh báo đã lưu.</p> : <div className="av2-scroll"><table><thead><tr><th>Tín hiệu</th><th>Video</th><th>Mức độ</th><th>Trước → sau / khoảng đo</th><th>Cặp lần đo / thời điểm lưu</th></tr></thead><tbody>{saved.map(a => <tr key={a.id}><td>{signalNames[a.signal] ?? a.signal}</td><td><VideoLink title={a.socialContent.title} url={a.socialContent.url} /></td><td>{a.severity === 'high' ? 'Cao' : 'Vừa'}</td><td>{fmt(a.evidence.before)} → {fmt(a.evidence.after)}<span className="av2-muted">{fmt(a.evidence.hours, 2)} giờ<br />{date(a.evidence.from)}<br />{date(a.evidence.to)}</span></td><td>#{a.fromMetricId} → #{a.toMetricId}<span className="av2-muted">{date(a.createdAt)}</span></td></tr>)}</tbody></table></div>}
    </section>
  </div>;
}
