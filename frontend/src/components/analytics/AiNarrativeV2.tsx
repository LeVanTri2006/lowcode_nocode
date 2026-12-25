import { apiRequest, ApiError } from '../../services/api/client';
import { useApiResource } from '../../hooks/api/useApiResource';

type Narratives = { stages: { stage: number; state: string; result: { entries: { factId: string; findingId: string; text: string; title?: string; actionTitle?: string }[] } | null }[] };
export function AiNarrativeV2({ stage, query }: { stage: number; query: string }) {
  const { data } = useApiResource(async signal => {
    try { return await apiRequest<Narratives>('/api/ai-v2/narratives' + query, { signal }); }
    catch (error) { if (error instanceof ApiError && error.status === 403) return null; throw error; }
  }, [query]);
  const result = data?.stages.find(s => s.stage === stage);
  if (!result || result.state === 'TEMPLATE') return null;
  return <section className="av2-panel" aria-label="Gợi ý AI">
    <h2>Gợi ý AI cần xem xét</h2>
    {result.state === 'READY' ? result.result?.entries.map(entry => <p key={entry.factId}>
      <a href={'/wf06' + query + '#' + entry.findingId}>Xem bằng chứng</a> · {(entry.title || entry.actionTitle) && <><b>{entry.title ?? entry.actionTitle}</b> — </>}{entry.text}
    </p>) : <p>{result.state === 'PROCESSING' ? 'Đang chờ gợi ý AI.' : 'Đang sử dụng nội dung theo mẫu. Gợi ý AI chưa có kết quả hợp lệ.'}</p>}
  </section>;
}
