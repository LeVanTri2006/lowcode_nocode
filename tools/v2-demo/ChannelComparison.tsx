import type {PerformanceRow} from '../../services/api/analyticsV2Api';
import type {TrendReport} from '../../services/api/trendsV2';

const number=new Intl.NumberFormat('vi-VN');
export function ChannelComparison({videos,groups}:{videos?:PerformanceRow[];groups?:TrendReport['rows']}){
  const channels=new Map<number,{id:number;name:string;count:number;views:number[];topics:Set<string>;paired:number}>();
  function get(id:number,name:string){
    const row=channels.get(id)??{id,name,count:0,views:[] as number[],topics:new Set<string>(),paired:0};
    channels.set(id,row);
    return row;
  }
  for(const video of videos??[]){
    const row=get(video.competitorId,video.competitorName);
    row.count++;
    if(video.youtube.views!==null)row.views.push(video.youtube.views);
  }
  for(const group of groups??[]){
    const row=get(group.scope.channel,group.scope.channelName);
    row.count+=group.videos.length;
    row.paired+=group.sampleSize;
    if(group.topic)row.topics.add(group.topic);
  }
  if(!channels.size)return null;
  return <section className="channel-comparison">
    <h2>So sánh đối thủ</h2>
    <p>{videos?'Số lượt xem ở lần đo gần nhất của từng video. Các video có thể khác tuổi và thời điểm đo.':'Số video thuộc phạm vi đã chọn. Tính chủ đề hợp lệ và các cặp số đo hợp lệ.'}</p>
    <div><table>
      <thead><tr><th>Kênh</th><th>Video</th><th>{videos?'Có số lượt xem':'Chủ đề'}</th><th>{videos?'Trung vị lượt xem':'Đủ mốc 24/48 giờ'}</th></tr></thead>
      <tbody>{[...channels.values()].map(row=>{
        const sorted=row.views.sort((a,b)=>a-b),n=sorted.length;
        const median=n?(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2:null;
        return <tr key={row.id}><th scope="row">{row.name}</th><td>{row.count}</td>
          <td>{videos?n:row.topics.size}</td><td>{videos?(median===null?'Chưa có số đo':number.format(median)):row.paired+'/'+row.count}</td></tr>
      })}</tbody>
    </table></div>
    {videos&&[...channels.values()].map(c=>{
      const ranked=videos.filter(v=>v.competitorId===c.id&&v.youtube.views!==null)
        .sort((a,b)=>b.youtube.views!-a.youtube.views!||a.id-b.id).slice(0,5);
      return <div key={c.id}><h3>{c.name} · Top 5 theo lượt xem tích lũy</h3>
        {ranked.length?<table><thead><tr><th>Hạng</th><th>Video</th><th>Lượt xem</th><th>Đo lúc</th></tr></thead>
        <tbody>{ranked.map((v,i)=><tr key={v.id}><td>{i+1}</td><td>{v.title}</td>
          <td>{number.format(v.youtube.views!)}</td><td>{v.youtube.capturedAt?new Date(v.youtube.capturedAt).toLocaleString('vi-VN'):'—'}</td></tr>)}</tbody></table>:<p>Chưa có số đo lượt xem.</p>}</div>
    })}
  </section>;
}
