import React,{useState} from 'react';
import {defaultSemesterStart,makeCourse,WEEKDAYS} from '../core/courses.ts';
import {validate,type Entry,type Course} from '../core/model.ts';
import type {Item} from '../database/store.ts';

export function CourseEditor({course,date,save,dirty,submitLabel='保存课程'}:{course?:Item;dirty:()=>void;date:string;save:(data:Entry)=>void;submitLabel?:string}){
 const initial=(course?.data as Course|undefined)??makeCourse('',date,1);
 const [title,setTitle]=useState(initial.title);
 const [weekday,setWeekday]=useState(initial.weekday);
 const [startTime,setStartTime]=useState(initial.startTime);
 const [endTime,setEndTime]=useState(initial.endTime);
 const [location,setLocation]=useState(initial.location??'');
 const [teacher,setTeacher]=useState(initial.teacher??'');
 const [semesterStart,setSemesterStart]=useState(defaultSemesterStart(initial,date));
 const [weeks,setWeeks]=useState(initial.weeks??'');
 const [weekType,setWeekType]=useState<NonNullable<Course['weekType']>>(initial.weekType??'all');
 const [until,setUntil]=useState(initial.effectiveUntil??'');
 const [error,setError]=useState('');
 function submit(event:React.FormEvent){
  event.preventDefault();
  try{
   const data:Course={...initial,title:title.trim(),weekday,startTime,endTime,location,teacher,
     startDate:semesterStart,semesterStart,weeks:weeks.trim(),weekType,
     effectiveUntil:until||null,deleted:false,status:'pending',due:null,start:null,end:null,sources:initial.sources};
   validate(data);save(data);
  }catch(err){setError(err instanceof Error?err.message:String(err));}
 }
 return <form className="form" onChange={dirty} onSubmit={submit}>
  <label>课程名称<input required autoFocus value={title} onChange={e=>setTitle(e.target.value)} placeholder="如：高等数学A"/></label>
  <div className="row2"><label>星期<select value={weekday} onChange={e=>setWeekday(Number(e.target.value))}>{WEEKDAYS.map((name,index)=><option key={name} value={index+1}>{name}</option>)}</select></label>
  <label>教室<input value={location} onChange={e=>setLocation(e.target.value)} placeholder="如：教三201"/></label></div>
  <div className="row2"><label>开始时间<input required type="time" value={startTime} onChange={e=>setStartTime(e.target.value)}/></label>
  <label>结束时间<input required type="time" value={endTime} onChange={e=>setEndTime(e.target.value)}/></label></div>
  <label>教师（可选）<input value={teacher} onChange={e=>setTeacher(e.target.value)} placeholder="如：王老师"/></label>
  <div className="row2"><label>学期第1周周一<input required type="date" value={semesterStart} onChange={e=>setSemesterStart(e.target.value)}/></label>
  <label>周次类型<select value={weekType} onChange={e=>setWeekType(e.target.value as typeof weekType)}><option value="all">每周</option><option value="odd">单周</option><option value="even">双周</option></select></label></div>
  <label>上课周次<input value={weeks} onChange={e=>setWeeks(e.target.value)} placeholder="如 1-16 或 2-5,10-18；留空表示每周"/></label>
  <label>学期结束（可空）<input type="date" value={until} onChange={e=>setUntil(e.target.value)}/></label>
  <p className="hint">课程按所选周次每周重复，自动出现在对应日期的「今日安排」中；不需要每天手动创建或标记完成。学期第1周周一用于计算单双周与周次。</p>
  {error&&<p role="alert">{error}</p>}<button className="primary">{submitLabel}</button>
 </form>;
}
