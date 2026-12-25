import {liveReport,permits} from '../services/live-v2';
import {createHash} from 'node:crypto';
import type {PrismaClient} from '@prisma/client';
import {trendReport, type TrendReport} from './trends-v2';
import {topicDemo,demoEnd} from './trends-demo';

const hash=(data:unknown)=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
export type Stub=(facts:string[])=>Promise<unknown>;
export function snapshot(report:TrendReport, enrich=false, channel?:number){
  if((report.source!=='synthetic' && !(report.source==='youtube' && !enrich && permits('derived')))||!report.derivedMetricsAllowed) throw Error('Source locked');
  const seen=new Set<string>();
  const rows=report.rows.filter(row=>{
    if(row.schemaVersion!==1||row.source!==report.source||!row.derivedMetricsAllowed||
      JSON.stringify(row.period)!==JSON.stringify(report.period)|| (channel && row.scope.channel!==channel)) throw Error('Invalid evidence');
    const {findingId,...evidence}=row;
    if(!findingId){
      if(row.highlighted||row.growth!==null) throw Error('Missing ID');
      return true;
    }
    if(hash(evidence)!==findingId) throw Error('Invalid revision');
    if(seen.has(findingId))return false;
    seen.add(findingId);
    return true;
  });
  const findings=rows.filter(r=>r.findingId&&r.topic);
  const facts=findings.map(r=>{
    const change=r.growth===null?null:r.growth.toLocaleString('vi-VN',{maximumFractionDigits:2})+'%';
    const measured=r.videos.flatMap(v=>v.latest?.views!=null?[v.latest.views]:[]);
    const observation=r.period.mode==='quick'?
      measured.length+' video có nhãn về '+r.topic+' · Lượt xem tích lũy ở lần đo gần nhất của từng video: '+measured.join(', ')+'. Video có thể khác tuổi. Chưa kết luận xu hướng theo kỳ.':
      r.descriptive?
      'Có '+r.videos.length+' video có nhãn về '+r.topic+'. Chưa đủ lịch sử để kết luận tăng giảm. Chỉ xem xét thử nghiệm nội dung và rủi ro thiếu mẫu.':
      change===null?'Có video nổi bật. Chưa đủ dữ liệu để kết luận xu hướng.':
      'Trung vị lượt xem tăng thêm từ giờ 24 đến giờ 48 thay đổi từ '+r.previous.median+' → '+r.current.median+' ('+change+').';
    return {...r,observation,factId:'fact-'+r.findingId};
  });
  const liveYoutube=report.source==='youtube';
  const opportunities=facts.filter(f=>f.descriptive||f.highlighted||f.status==='rising').map(f=>({
    factId:f.factId,findingId:f.findingId,
    title:liveYoutube
      ?'Cơ hội khác biệt hóa: '+f.topic
      :(f.topic==='Camera điện thoại'?'Thử so sánh camera của hai điện thoại':'Thử một video so sánh về '+f.topic),
    why:liveYoutube
      ?(f.descriptive
        ?`${f.scope.channelName} đang khai thác chủ đề "${f.topic}" (nhóm ${f.scope.group}). Nên tìm góc tiếp cận khác biệt hoặc khía cạnh người xem còn thiếu thay vì làm trùng.`
        :f.status==='rising'?'Chủ đề tăng qua hai kỳ — nên khai thác góc cạnh tranh khác biệt.':'Có video nổi bật trong kỳ này — nên chọn góc tiếp cận mới để cạnh tranh.')
      :(f.descriptive?'Giả thuyết dựa trên chủ đề đã phân loại, chưa có kết luận về hiệu suất.':f.status==='rising'?'Chủ đề tăng qua hai kỳ.':f.growth===null?'':'Có video nổi bật trong kỳ này.'),
  }));
  const risks=facts.filter(f=>f.descriptive||f.growth!==null&&['rising','falling'].includes(f.status)).map(f=>({
    factId:f.factId,findingId:f.findingId,priority:f.descriptive?'Chưa xếp hạng':Math.abs(f.growth!)>=50?'Cao':'Vừa',
    impact:f.descriptive?'Mẫu nhỏ có thể dẫn tới chọn sai chủ đề nếu coi số video là bằng chứng tăng trưởng.':f.status==='rising'?'Một video cùng góc tiếp cận có thể khó tạo khác biệt.':'Dùng kỳ trước làm mục tiêu có thể dẫn đến kỳ vọng quá cao.',
    watch:'Đối chiếu lại trung vị và độ phủ ở kỳ tiếp theo trước khi thay đổi lịch đăng.'
  })).sort((a,b)=>Number(b.priority==='Cao')-Number(a.priority==='Cao'));
  const ids=[...new Set([...risks.map(r=>r.factId),...opportunities.map(o=>o.factId)])];
  // Give each represented channel its first eligible action before repeating a channel.
  const leadByChannel=new Map<number,string>();
  if(report.source==='youtube')for(const id of ids){
    const channelId=facts.find(f=>f.factId===id)!.scope.channel;
    if(!leadByChannel.has(channelId))leadByChannel.set(channelId,id);
  }
  const ordered=[...new Set([...leadByChannel.values(),...ids])];
  const tasks=ordered.slice(0,Math.max(3,leadByChannel.size)).map((factId,i)=>{
    const f=facts.find(x=>x.factId===factId)!;
    const trial=opportunities.find(x=>x.factId===factId);
    return {factId,findingId:f.findingId,priority:i+1,due:['Trong 2 ngày','Trong 4 ngày','Trong 7 ngày'][i]??'Trong 7 ngày',
      action:f.status==='falling'
        ?(liveYoutube?`Rà soát hiệu quả chủ đề "${f.topic}" trước khi lên lịch sản xuất`:'Rà soát các video về '+f.topic+' trước khi lên lịch')
        :(liveYoutube?`Lên kịch bản góc mới cho chủ đề "${f.topic}" (nhóm ${f.scope.group})`:trial?.title??'Theo dõi '+f.topic),
      check:f.status==='falling'
        ?'Kiểm tra lại độ phủ và trung vị kỳ tới.'
        :(liveYoutube?`Đăng thử nghiệm và theo dõi lượt xem, tương tác ở mốc 24h–48h để đối chiếu với video tham chiếu của ${f.scope.channelName}.`:'Nếu được phép, ghi lượt xem ở giờ 24 và 48 rồi so phần tăng với các video cùng nhóm.')};
  });
  const config={schema:1,prompt:1,model:enrich?'stub-v1':'off',rules:1,channel:channel??'all'};
  const payload={config,source:report.source,period:report.period,derivedMetricsAllowed:true,rows,facts,opportunities,risks,tasks};
  return {key:hash(payload),...payload};
}
export async function liveSnapshot(db:PrismaClient,days:7|14=7,channel?:number){
  return snapshot(await liveReport(db,days,channel),false,channel);
}
// Only cache the fixed synthetic catalogue. Never cache live data here.
const catalogue=new Map<string,ReturnType<typeof snapshot>>();
export function demoSnapshot(days:7|14,channel?:number,enrich=false){
  const key=JSON.stringify([days,channel,enrich]);
  const cached=catalogue.get(key);
  if(cached)return cached;
  const {videos,confirmed}=topicDemo();
  const data=snapshot(trendReport(videos,days,demoEnd,channel,confirmed,true,true),enrich,channel);
  if(!channel||videos.some(v=>v.competitorId===channel))catalogue.set(key,data);
  return data;
}
type Snapshot=ReturnType<typeof demoSnapshot>;
export const mockNarrator:Stub=async ids=>({schemaVersion:1,factId:ids[0],focus:'review'});
export async function advance(db:PrismaClient,data:Snapshot,stage:number,stub:Stub=mockNarrator,timeout=1500){
  const {key}=data;
  if(stage===6) await db.insightSnapshot.createMany({data:[{key,payload:JSON.parse(JSON.stringify(data))}],skipDuplicates:true});
  if(stage>6)await db.insightSnapshot.updateMany({where:{key,stage:stage-1},data:{stage}});
  const row=await db.insightSnapshot.findUnique({where:{key}});
  if(!row||row.stage<stage)return null;
  if(data.source==='synthetic'&&stage===10&&data.config.model!=='off'&&data.tasks.length){
    const claim=await db.insightSnapshot.updateMany({where:{key,state:'TEMPLATE'},data:{state:'PROCESSING'}});
    if(claim.count){
      const ids=data.tasks.map(t=>t.factId);
      let timer:NodeJS.Timeout|undefined;
      let state='INVALID', narrative;
      try{
        const result=await Promise.race([stub(ids),new Promise<never>((_,reject)=>{
          timer=setTimeout(()=>reject(Error('TIMEOUT')),timeout);
        })]) as Record<string,unknown>;
        if(result&&Object.keys(result).sort().join(',')==='factId,focus,schemaVersion'&&result.schemaVersion===1&&
          result.focus==='review'&&typeof result.factId==='string'&&ids.includes(result.factId)){
          narrative={schemaVersion:1,factId:result.factId,focus:'review'};
          state='READY';
        }
      }catch(e){
        state=e instanceof Error&&['429','503','TIMEOUT'].includes(e.message)?e.message:'FAILED';
      }finally{clearTimeout(timer)}
      await db.insightSnapshot.update({where:{key},data:{state,narrative}});
    }
  }
  return db.insightSnapshot.findUnique({where:{key}});
}
