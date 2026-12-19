import {day,type Entry} from './model.ts';
import {shiftDay,startOfWeek,weekdayOf,weekDates,scheduleForDate} from './courses.ts';

const days='一二三四五六日';
function isoWeekday(value:string){
 return Number(value)||days.indexOf(value==='天'?'日':value)+1;
}
const weekday=/下(?:周|星期|礼拜)([一二三四五六日天]|[1-7](?![0-9:：]))/;
export function relativeDay(raw:string,reference:string):string|null {
 if(!day(reference))return null;
 if(raw.includes('明天'))return shiftDay(reference,1);
 if(raw.includes('后天'))return shiftDay(reference,2);
 if(raw.includes('今天'))return reference;
 const match=raw.match(weekday);
 return match?shiftDay(startOfWeek(reference),6+isoWeekday(match[1])):null;
}

export function wallTime(now:Date,zone:string){
 return new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);
}

// A QQ separator describes messages below it, not the event itself.
export function messageDay(stamp:string,zone:string,now:Date){
 const local=wallTime(now,zone),today=local.slice(0,10);
 const s=stamp.trim().replace(/：/g,':').replace(/\s+/g,' ');
 const date=s.match(/^(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?/);
 if(date){
  const d=[date[1],date[2].padStart(2,'0'),date[3].padStart(2,'0')].join('-');
  return day(d)&&d<=today?d:'';
 }
 const parts=s.match(/^(今天|昨天|前天|(?:星期|周|礼拜)[一二三四五六日天1-7])(?:\s*([01]?\d|2[0-3]):([0-5]\d))?$/);
 if(!parts)return '';
 const [,label,h,m]=parts;
 if(label==='今天'||label==='昨天'||label==='前天')return shiftDay(today,-['今天','昨天','前天'].indexOf(label));
 const ago=(weekdayOf(today)-isoWeekday(label.slice(-1))+7)%7;
 const later=ago===0&&h&&h.padStart(2,'0')+':'+m>local.slice(-5);
 return shiftDay(today,later?-7:-ago);
}

export interface Timing {
 stamp:string;sent:string;target:string;weekOnly:boolean;caption:string;conflict:boolean;
}
export function resolveTiming(raw:string,stamp:string,reference:string,zone:string,now:Date):Timing|undefined{
 const s=raw.replace(/\s/g,'');
 if(!/今天|明天|后天|下(?:周|星期|礼拜)/.test(s))return;
 const inferred=messageDay(stamp,zone,now);
 const sent=day(reference)?reference:inferred;
 const weekOnly=/下(?:周|星期|礼拜)/.test(s)&&!weekday.test(s);
 const target=sent?(weekOnly?shiftDay(startOfWeek(sent),7):relativeDay(s,sent)||''):'';
 const explicit=s.match(/(\d{1,2})月(\d{1,2})[日号]/);
 const conflict=!!((s.match(/今天|明天|后天|下(?:周|星期|礼拜)/g)?.length??0)>1 ||
   explicit&&(weekOnly||Number(explicit[1])!==Number(target.slice(5,7))||Number(explicit[2])!==Number(target.slice(8))));
 const basis=reference?'参考日':/星期|周|礼拜/.test(stamp)?'推算发送日':'发送日';
 const caption=(stamp?stamp+' · ':'')+(sent?basis+' '+sent:'发送日期待核实')+
   (conflict?' · 日期冲突，请核对':target?' → '+(weekOnly?target+' 至 '+shiftDay(target,6):target):'');
 return {stamp,sent,target:conflict?'':target,weekOnly,caption,conflict};
}

export function classOptions(entries:{id:string;data:Entry}[],candidate:Entry,timing:Timing){
 if(!timing.target||timing.conflict)return [];
 const normalize=(s:string)=>s.normalize('NFKC').replace(/[\s()·-]/g,'').replace(/(?:I{1,3}|[一二三])$/,'');
 const topic=normalize(candidate.title+' '+candidate.sources.map(s=>s.name).join(' '));
 const courses=entries.filter(({data})=>{
  const title=normalize(data.title);
  return data.kind==='course'&&title.length>=2&&topic.includes(title);
 });
 const dates=timing.weekOnly?weekDates(timing.target):[timing.target];
 return dates.flatMap(d=>scheduleForDate(courses,d));
}

// Reconstruct only explicit clocks from the notice, never from the chat separator.
export function eventTimes(raw:string,timing:Timing,zone:string){
 const result:{start:string|null;end:string|null}={start:null,end:null};
 if(!timing.target||timing.weekOnly)return result;
 const normalized=raw.replace(/：/g,':').replace(/(十二|十一|十|[一二两三四五六七八九])(?=点)/g,
  v=>String(v==='两'?2:'一二三四五六七八九十'.indexOf(v)+1||(v==='十一'?11:12)));
 const times=[...normalized.matchAll(/(上午|下午|中午|晚上)?\s*(\d{1,2})(?::([0-5]\d)|点(半|[0-5]?\d分?)?)/g)];
 if(!times.length||times.length>2)return result;
 for(const [i,t] of times.entries()){
  let h=Number(t[2]);
  const part=t[1]||times[0][1];
  if(h<12&&(/下午|晚上/.test(part)||part==='中午'&&h<6))h+=12;
  if(h>23)continue;
  const m=t[3]||(t[4]==='半'?'30':parseInt(t[4])||0);
  const local=timing.target+' '+String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
  const nominal=Date.parse(local.replace(' ','T')+'Z');
  const at=new Date(2*nominal-Date.parse(wallTime(new Date(nominal),zone).replace(' ','T')+'Z'));
  if(wallTime(at,zone)===local)result[i?'end':'start']=at.toISOString().replace('.000Z','Z');
 }
 return result;
}
