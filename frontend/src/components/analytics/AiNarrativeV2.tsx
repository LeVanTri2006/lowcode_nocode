import { apiRequest, ApiError } from '../../services/api/client';
import { useApiResource } from '../../hooks/api/useApiResource';

type ExecutiveSummary = { headline: string; overview: string; highlights: string[]; recommendation: string; dataLimitations: string };
type Narratives = { stages: { stage: number; state: string; result: { executiveSummary?: ExecutiveSummary; entries: { factId: string; findingId: string; text: string; title?: string; actionTitle?: string }[] } | null }[] };
export function AiNarrativeV2({ stage, query }: { stage: number; query: string }) {
  const { data } = useApiResource(async signal => {
    try { return await apiRequest<Narratives>('/api/ai-v2/narratives' + query, { signal }); }
    catch (error) { if (error instanceof ApiError && error.status === 403) return null; throw error; }
  }, [query]);
  const result = data?.stages.find(s => s.stage === stage);
  const exec = stage === 10 && result?.state === 'READY' ? result.result?.executiveSummary : undefined;
  if (!result || result.state === 'TEMPLATE') return null;
  return <section className={exec ? 'av2-panel exec10' : 'av2-panel'} aria-label={exec ? 'Tóm tắt điều hành AI' : 'Gợi ý AI'}>
    {exec ? <>
      <span className="tag10">Tóm tắt điều hành · Gemini WF10</span>
      <h2 className="exec10-title">{exec.headline}</h2>
      <div className="exec10-grid">
        <div className="exec10-block"><h3>1. Tổng quan cạnh tranh</h3><p>{exec.overview}</p></div>
        <div className="exec10-block"><h3>2. Điểm nổi bật đáng chú ý</h3><ul>{exec.highlights.map((h, i) => <li key={i}>{h}</li>)}</ul></div>
        <div className="exec10-block exec10-rec"><h3>3. Định hướng chiến lược trọng tâm</h3><p>{exec.recommendation}</p></div>
        <div className="exec10-block exec10-limit"><h3>4. Lưu ý giới hạn dữ liệu</h3><p>{exec.dataLimitations}</p></div>
      </div>
      {result.result?.entries.length ? <div className="exec10-refs">
        <h3>Bằng chứng trọng tâm trong báo cáo</h3>
        {result.result.entries.map(entry => <p key={entry.factId}>
          <a href={'/wf06' + query + '#' + entry.findingId}>Xem bằng chứng</a> · {entry.text}
        </p>)}
      </div> : null}
    </> : <>
      <h2>Gợi ý AI cần xem xét</h2>
      {result.state === 'READY' ? result.result?.entries.map(entry => <p key={entry.factId}>
        <a href={'/wf06' + query + '#' + entry.findingId}>Xem bằng chứng</a> · {(entry.title || entry.actionTitle) && <><b>{entry.title ?? entry.actionTitle}</b> — </>}{entry.text}
      </p>) : <p>{result.state === 'PROCESSING' ? 'Đang chờ gợi ý AI.' : 'Đang sử dụng nội dung theo mẫu. Gợi ý AI chưa có kết quả hợp lệ.'}</p>}
    </>}
  </section>;
}
