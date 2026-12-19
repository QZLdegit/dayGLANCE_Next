import React,{useState} from 'react';
import {mobile} from './platform';
import {Button,Empty} from './components';
import {localDay,type Course} from '../core/model.ts';
import {blocks,courseRow,WEEKDAYS,occurrence,shiftDay,semesterWeek,startOfWeek,weekDates,weeksLabel} from '../core/courses.ts';
import type {Item} from '../database/store.ts';

function shortDate(date:string){return date.slice(5).replace('-','/');}
function coursesOf(items:Item[]):{id:string;data:Course}[]{
 return items.filter(item=>item.data.kind==='course'&&!item.data.deleted).map(item=>({id:item.id,data:item.data as Course}));
}

/** Weekly timetable. Courses keep one repeating definition per course and are
 *  derived into each week instead of creating one record per day. */
export function CoursePage({items,onOpen,onNew}:{items:Item[];onOpen:(id:string)=>void;onNew:()=>void}){
 const [anchor,setAnchor]=useState(localDay());
 const days=weekDates(anchor);
 const monday=startOfWeek(anchor),today=localDay();
 const courses=coursesOf(items);
 const [list,setList]=useState(mobile);
 const byDay=days.map(d=>courses.filter(c=>occurrence(c.data,d)).sort((a,b)=>a.data.startTime.localeCompare(b.data.startTime)));
 const card=({id,data}:typeof courses[number])=><button className="course-card" key={id} onClick={()=>onOpen(id)}>
   <span className="time">{data.startTime}–{data.endTime}</span>
   <b>{data.title}</b>
   {data.location&&<small>{data.location}</small>}
   {data.teacher&&<small>{data.teacher}</small>}
   {weeksLabel(data)&&<small className="weeks">{weeksLabel(data)}</small>}
 </button>;
 const anchorCourse=courses.find(course=>course.data.semesterStart);
 const weekNo=anchorCourse?semesterWeek(anchorCourse.data.semesterStart!,anchor):null;
 return <section className="courses panel">
  <header className="weekbar"><div><h2>周课表{weekNo?` · 第${weekNo}周`:''}</h2><small>{monday} 至 {shiftDay(monday,6)}</small></div>
   <div className="actions"><button onClick={()=>setList(!list)}>{list?'按节次排':'按天看'}</button><Button icon="prev" aria-label="上一周" onClick={()=>setAnchor(shiftDay(anchor,-7))}/><button onClick={()=>setAnchor(today)}>回到本周</button><Button icon="next" aria-label="下一周" onClick={()=>setAnchor(shiftDay(anchor,7))}/><Button className="primary" icon="plus" onClick={onNew}>添加课程</Button></div></header>
  {courses.length?list?<div className="daily-courses">{days.map((d,i)=>
   <section className={'daycol'+(d===today?' today':'')} key={d}>
    <h3>{WEEKDAYS[i]}<small>{shortDate(d)}</small></h3>
    {byDay[i].length?byDay[i].map(card):<small>无课</small>}
   </section>)}</div>:<div className="timetable-wrap">
    <table className="timetable" aria-label="按节次排列的周课表">
     <thead><tr><th scope="col">时段</th>{days.map((d,i)=><th key={d} scope="col" className={d===today?'today':''}>{WEEKDAYS[i]} <small>{shortDate(d)}</small></th>)}</tr></thead>
     <tbody>{blocks.map(([label,start,end],row)=><tr key={start}>
       <th scope="row">{label}<small>{start}<br/>{end}</small></th>
       {byDay.map((day,i)=><td key={days[i]} className={days[i]===today?'today':''}>{day.filter(c=>courseRow(c.data.startTime)===row).map(card)}</td>)}
     </tr>)}</tbody>
    </table>
   </div>:<Empty icon="courses" title="还没有课程"><span>学期开始时录入一次课表，之后每周自动显示在今日安排中。</span><button onClick={onNew}>添加课程</button></Empty>}
 </section>;
}
