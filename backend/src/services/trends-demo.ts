import type {TopicVideo} from './trends-v2';
export const demoEnd=Date.UTC(2026,11,22);
export function topicDemo(){
  const videos:TopicVideo[]=[], confirmed:Record<string,string>={};
  for (const [topic,before,after,channel] of [
    ['Camera điện thoại',200,360,1],['Pin và sạc',300,180,1],['Tai nghe',0,30,2],['Laptop',50,100,2],['',80,100,1]
  ] as const){
    for(const current of [false,true]) for(let n=0;n<(topic==='Laptop'||!topic?1:3);n++){
      const id=100+videos.length, published=demoEnd-(3+n+(current?0:7))*86400000;
      const values=topic==='Laptop'?[90000]:[100+n,100+n+(current?after:before)];
      if(topic)confirmed[id]=topic;
      videos.push({id,competitorId:channel,competitor:{name:channel===1?'Góc công nghệ':'Thiết bị số'},platform:'youtube',
        title:(topic||'Video mới')+' · '+(n+1),url:'https://www.youtube.com/watch?v=DEMO0000'+id,
        publishedAt:new Date(published),comparisonGroup:'Đánh giá dài',comparisonGroupSource:'manual',
        aiAnalysis:topic?{id,topic}:null,socialMetrics:values.map((views,i)=>({id:id*10+i,capturedAt:new Date(published+(i+1)*86400000),views,likes:null,comments:null}))});
    }
  }
  return {videos,confirmed};
}
