import {localDay,type Entry} from './model.ts';
import {shiftDay,scheduleForDate} from './courses.ts';

export function reminders(items:{id:string;data:Entry}[],now=Date.now()){
 const day=localDay(new Date(now));
 const alarms:{at:number;title:string}[]=[];
 const add=(time:number,title:string)=>{
   if(time>now)alarms.push({at:time,title});
 };
 for(let offset=0;offset<14;offset++){
   const date=shiftDay(day,offset);
   for(const row of scheduleForDate(items,date)){
     if(localDay(row.start)===date)add(+row.start,row.data.title);
   }
 }
 for(const {data} of items){
   if(data.kind==='task'&&!data.deleted&&data.status==='pending'&&data.due?.precision==='minute')
     add(Date.parse(data.due.value),'待办截止 · '+data.title);
 }
 return alarms.sort((a,b)=>a.at-b.at).slice(0,60);
}
