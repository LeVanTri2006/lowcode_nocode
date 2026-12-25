import { useState } from 'react';
import { apiRequest } from '../../services/api/client';
import { useApiResource } from '../../hooks/api/useApiResource';

type Proposal = {
  key: string; proposal: string | null; model: string; promptVersion: string;
  review: { id: number; topic: string; reviewer: string; reviewedAt: string; taskKey: string } | null;
};

export function TopicReview({ id }: { id: number }) {
  const url = '/api/ai-v2/review/' + id;
  const { data, refresh, loading, error } = useApiResource(signal => apiRequest<Proposal>(url, { signal }), [id]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  if (loading || error || !data) return null;
  const { review, proposal, key } = data;
  return <section className="ui-card" style={{ padding: 16 }}>
    <h3>Duyệt chủ đề cho WF06</h3>
    {review && <p>Đã duyệt · <b>{review.topic}</b> · {review.reviewer} · {new Date(review.reviewedAt).toLocaleString('vi-VN')} · {review.taskKey.slice(0, 10)}</p>}
    {proposal && <form key={key + review?.id} onSubmit={async e => {
      e.preventDefault();
      const topic = new FormData(e.currentTarget).get('topic');
      setBusy(true);
      try {
        await apiRequest(url, { method: 'POST', body: { key, topic, previousId: review?.id ?? null } });
        setMessage('Đã lưu nhãn và người duyệt.');
        refresh();
      } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Không lưu được nhãn.'); }
      finally { setBusy(false); }
    }}>
      <p>AI đề xuất · {proposal} · {data.model} · {data.promptVersion} · {key.slice(0, 10)}</p>
      <label>Chủ đề xác nhận <input className="list-select" name="topic" required maxLength={160}
        defaultValue={review?.taskKey === key ? review.topic : proposal}/></label>
      <button className="btn btn-primary" disabled={busy}>Duyệt và lưu</button>
    </form>}
    {!proposal && <p>Chưa có đề xuất cho phiên bản hiện tại.</p>}
    <span role="status">{message}</span>
  </section>;
}
