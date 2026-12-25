import {useContext,useState} from 'react';
import {Check,PenLine,Sparkles} from 'lucide-react';
import {LiveData} from '../../components/layout/DemoRun';
import {apiRequest} from '../../services/api/client';
import {useApiResource} from '../../hooks/api/useApiResource';

type Proposal={key:string;proposal:string|null;group?:string;review:{id:number;topic:string;taskKey:string;reviewer:string}|null};
export function TopicReview({id}:{id:number}){
  const live=useContext(LiveData);
  const manual=live?.manual.find(v=>v.id===id);
  const used=live?.usage?.rows.some(r=>r.workflow==='WF03'&&r.retry&&r.state==='RESERVED'&&(r.scope??live.channel)===live.channels.find(c=>c.id===manual?.competitorId)?.channelId);
  const url='/api/ai-v2/review/'+id;
  const {data,refresh,loading,error}=useApiResource(signal=>apiRequest<Proposal|null>(url,{signal}),[id]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [saved,setSaved]=useState('');
  if(!manual&&loading)return <p className="studio-notice">Đang tải nhãn…</p>;
  if(!manual&&error)return <button className="studio-log" onClick={refresh}>Tải lại nhãn</button>;
  const key=manual?.key??data?.key;
  if(!key||(!manual&&!data?.proposal))return <p className="studio-notice">Chưa có đề xuất cho phiên bản này.</p>;
  const review=data?.review?.taskKey===key?data.review:null;
  const done=manual?.state==='MANUAL_REVIEWED'||!!saved;
  return <section className="studio-review">
    <h3>{manual?<PenLine size={17}/>:<Sparkles size={17}/>}{manual?'Phân loại thủ công':'Nhãn Gemini · Có thể chỉnh sửa'}</h3>
    {done?<p role="status">Đã lưu thủ công · <b>{saved||manual?.topic}</b> {manual?.group&&' · '+manual.group}</p>:<>
      <p>{manual?(manual.state==='INSUFFICIENT'?'Gemini chưa đủ căn cứ.':'Kết quả chưa đạt yêu cầu.')+' Bạn có thể nhập nhãn mà không gọi lại Gemini.':<>Gemini đề xuất <b>{data?.proposal}</b></>}</p>
      {review&&<p>Đã duyệt bởi {review.reviewer} · {review.topic}</p>}
      {manual&&!['INVALID','INSUFFICIENT'].includes(manual.state)&&<p role="alert">Trạng thái WF03 · {manual.state}. Xem Nhật ký chạy.</p>}
      {manual&&['INVALID','INSUFFICIENT'].includes(manual.state)&&(used?<p>Đã dùng lượt thử lại của WF03.</p>:<div className="studio-retry">
        <button type="button" className="studio-log" disabled={busy||!live?.usage||!live.ai} onClick={async()=>{
          setBusy(true);
          try{
            await apiRequest('/api/workflows/wf03/run',{method:'POST',body:{retry:{id,key}}});
            setMessage('Đã gửi video này đến WF03. Theo dõi trong Nhật ký chạy.');
          }catch(err){setMessage(err instanceof Error?err.message:'Không gửi được yêu cầu.')}
          finally{setBusy(false)}
        }}>Phân tích lại video này</button>
        <small>Dùng 1 lượt Gemini bổ sung cho kênh này. Các video đã có kết quả được giữ nguyên.</small>
      </div>)}
      <form key={key+review?.id} onSubmit={async e=>{
        e.preventDefault();
        const fields=new FormData(e.currentTarget);
        const topic=String(fields.get('topic')).trim(),group=String(fields.get('group')).trim();
        if(!topic||!group)return setMessage('Điền cả chủ đề và nhóm so sánh.');
        setBusy(true);
        try{
          await apiRequest(url,{method:'POST',body:{key,topic,group,manual:!!manual,previousId:review?.id??null}});
          if(manual)setSaved(topic);
          else {setMessage('Đã lưu nhãn cho WF06.');refresh()}
        }catch(err){setMessage(err instanceof Error?err.message:'Không lưu được nhãn.')}
        finally{setBusy(false)}
      }}>
        <label>Chủ đề<input required name="topic" maxLength={160} defaultValue={review?.topic??data?.proposal??''} placeholder="Nhập chủ đề video"/></label>
        <label>Nhóm so sánh<input required name="group" maxLength={100} defaultValue={data?.group??''} placeholder="Ví dụ, video ngắn"/></label>
        <small>Dùng cùng tên nhóm cho các video có thể so sánh.</small>
        <button disabled={busy} className="btn btn-primary"><Check size={16}/>{busy?'Đang lưu…':manual?'Lưu nhãn thủ công':review?'Cập nhật nhãn':'Lưu chỉnh sửa'}</button>
      </form>
      {message&&<p role="status">{message}</p>}
    </>}
  </section>
}
