import React,{useState} from 'react';
import {makeTask,validate,type Entry,type Deadline} from '../core/model.ts';
import type {Item} from '../database/store.ts';
function localInput(value:string){const d=new Date(value);if(!Number.isFinite(+d))return '';return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
export function EntryEditor({task,date,kind,dirty,save,submitLabel='保存到本机'}:{task?:Item;date:string;kind:'task'|'event';dirty:()=>void;save:(data:Entry)=>void;submitLabel?:string}){
 const initial=task?.data??makeTask('',date,null,'');
 const [title,setTitle]=useState(initial.title),[description,setDescription]=useState(initial.description??''),[startDate,setDate]=useState(initial.startDate);
 const [importance,setImportance]=useState(initial.importance),[source,setSource]=useState(''),[location,setLocation]=useState(initial.location??'');
 const [precision,setPrecision]=useState(initial.due?.precision??'none');
 const [value,setValue]=useState(initial.due&&'value'in initial.due?(initial.due.precision==='minute'?localInput(initial.due.value):initial.due.value):date);
 const [raw,setRaw]=useState(initial.due?.precision==='unknown'?initial.due.raw:'');
 const [start,setStart]=useState(initial.start?localInput(initial.start):task?'':date+'T09:00'),[end,setEnd]=useState(initial.end?localInput(initial.end):task?'':date+'T10:00');
 const [error,setError]=useState('');
 const type=task?.data.kind??kind;
 return <form className="form" onChange={dirty} onSubmit={e=>{e.preventDefault();try{
  if(type==='event'&&Date.parse(end)<=Date.parse(start))throw Error('结束时间须晚于开始，请检查日期和时刻');
  let due:Deadline=null;
  const zone=initial.due && 'zone' in initial.due?initial.due.zone:Intl.DateTimeFormat().resolvedOptions().timeZone;
  if(precision==='unknown')due={precision:'unknown',raw};
  if(precision==='date'||precision==='minute')due={precision,value:precision==='date'?value:new Date(value).toISOString().replace('.000Z','Z'),zone};
  const common={...initial,title:title.trim(),description,location,startDate:type==='event'?start.slice(0,10):startDate,importance,due,sources:task?initial.sources:makeTask(title,startDate,due,source).sources};
  const data:Entry=type==='task'?{...common,kind:'task',start:null,end:null}:{...common,kind:'event',start:new Date(start).toISOString().replace('.000Z','Z'),end:new Date(end).toISOString().replace('.000Z','Z')};
  validate(data);save(data);
 }catch(err){setError(err instanceof Error?err.message:String(err));}}}>
 <label>标题<input required autoFocus value={title} onChange={e=>setTitle(e.target.value)}/></label>
 {type==='task'&&<label>开始日期<input required type="date" value={startDate} onChange={e=>setDate(e.target.value)}/></label>}
 <label>重要性<select value={importance} onChange={e=>setImportance(e.target.value as typeof importance)}><option value="important">重要</option><option value="not_important">不重要</option></select></label>
 {type==='event'?<><label>开始时刻<input required type="datetime-local" value={start} onChange={e=>{setStart(e.target.value);setDate(e.target.value.slice(0,10));}}/></label><label>结束时刻<input required type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)}/></label>{start&&!end&&<button type="button" onClick={()=>setEnd(localInput(new Date(Date.parse(start)+3600000).toISOString()))}>结束设为开始后 1 小时</button>}<label>地点<input value={location} onChange={e=>setLocation(e.target.value)}/></label></>:<>
 <label>截止类型<select value={precision} onChange={e=>{setPrecision(e.target.value as typeof precision);setValue(e.target.value==='minute'?date+'T18:00':date);}}><option value="none">无截止</option><option value="date">仅日期</option><option value="minute">日期与时间</option><option value="unknown">待核实</option></select></label>
 {(precision==='date'||precision==='minute')&&<label>截止日期<input required type={precision==='date'?'date':'datetime-local'} value={value} onChange={e=>setValue(e.target.value)}/></label>}
 {precision==='unknown'&&<label>待核实文字<input value={raw} onChange={e=>setRaw(e.target.value)}/></label>}</>}
 <label>描述<textarea value={description} onChange={e=>setDescription(e.target.value)}/></label>
 {!task&&<label>来源文字<textarea value={source} onChange={e=>setSource(e.target.value)}/></label>}
 {error&&<p role="alert">{error}</p>}<button className="primary">{submitLabel}</button>
 </form>;
}
