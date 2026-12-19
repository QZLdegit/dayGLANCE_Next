import React,{useEffect,useRef,useState} from 'react';
import {priority} from '../core/schedule.ts';
import {useCloud} from './useCloud';
import {usePullSync} from './PullSync';
import {Transfer} from './Transfer';
import {AiSettings,Inbox} from './Inbox';
import {EntryEditor} from './EntryEditor';
import {Store,isDeadlineConflict,type Item} from '../database/store.ts';
import {Synchronizer} from '../sync/client.ts';
import {displayDue,localDay} from '../core/model.ts';
import {reminders} from '../core/reminders.ts';
import {request,mobile,pair,paired,exchange,applyPlatformTheme} from './platform';
import {Button,Empty,Sheet} from './components';
import {Icon,BrandMark} from './icons';
import {CourseEditor} from './CourseEditor';
import {CoursePage} from './CoursePage';
import {scheduleForDate,WEEKDAYS,weeksLabel} from '../core/courses.ts';
import type {Course} from '../core/model.ts';

const pages=mobile?['今日','收件箱','课程','我的']:['今日','收件箱','课程','历史','设置'];
const icons=['today','inbox','courses',...(mobile?[]:['history']),'settings'];
const quadrants=['重要且紧急','重要不紧急','紧急不重要','不重要不紧急'];
function asDate(s:string){return new Date(s+'T12:00:00');}
function shift(s:string,n:number){const d=asDate(s);d.setDate(d.getDate()+n);return localDay(d);}
function group(item:Item){return priority(item.data).group;}
function errorText(e:unknown){return e instanceof Error?e.message:String(e);}
function setAppearance(mode:string) {
 const dark=mode==='dark'||mode==='system'&&(window.androidHost?.systemDark()??matchMedia('(prefers-color-scheme: dark)').matches);
 document.documentElement.dataset.theme=dark?'dark':'light';
 applyPlatformTheme(dark,mode==='system');
}
const savedTheme=localStorage.getItem('theme')??'system';
setAppearance(savedTheme);

export function App({store}:{store:Store}) {
 const [page,nav]=useState('今日'),[date,setDate]=useState(localDay()),[tab,setTab]=useState('安排');
 const [theme,setTheme]=useState(savedTheme),[collapsed,collapse]=useState(false);
 const [sheet,show]=useState(''),[courseSheet,showCourse]=useState(''),[courseId,setCourseId]=useState(''),[selected,select]=useState(''),[error,fail]=useState(''),[working,busy]=useState(false);
 const [syncFailed,setSyncFailed]=useState(false);
 const [code,setCode]=useState(''),[message,setMessage]=useState(''),[online,setOnline]=useState(navigator.onLine);
 const [,refresh]=useState(0),[sync]=useState(()=>new Synchronizer(store,exchange));
 const [leaving,setLeaving]=useState<string[]>([]);
 function complete(id:string){
   apply(()=>{
     store.edit(id,{status:'completed'});
     if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
       setLeaving(ids=>[...ids,id]);
       setTimeout(()=>setLeaving(ids=>ids.filter(x=>x!==id)),170);
     }
   });
 }
 const [shareCount,setShareCount]=useState(0);
 useEffect(()=>{
   if(!mobile)return;
   function shared(){
     if(document.querySelector('dialog[open]')){setMessage('有新分享的图片，请关闭编辑后打开收件箱');return;}
     nav('收件箱');setShareCount(v=>v+1);
   }
   window.sharedImages=shared;
   window.androidHost!.request('ready','ready','{}');
   return ()=>{delete window.sharedImages;};
 },[]);
 const [search,setSearch]=useState('');
 useEffect(()=>{const tick=setInterval(()=>refresh(x=>x+1),30000);return ()=>clearInterval(tick);},[]);
 const dirty=useRef(false),lock=useRef(false),datePicker=useRef<HTMLInputElement>(null);
 const items=store.items(),queue=store.queue(),meta=store.meta(),conflicts=store.conflicts().filter(c=>c.open);
 const revision=items.map(i=>i.id+i.updated).join('|');
 const cloud=useCloud(store,theme,revision,[sheet,courseSheet].some(v=>v!==''&&v!=='detail'));
 const pull=usePullSync(mobile,page,cloud,()=>go('同步与设备'));
 const [alerts,setAlerts]=useState(mobile&&localStorage.getItem('alerts')==='on');
 const alarmList=alerts?JSON.stringify(reminders(items)):'';
 useEffect(()=>{
   if(!mobile||!alerts)return;
   request('reminders',{alarms:JSON.parse(alarmList)}).catch(()=>fail('未能设置本机提醒，请重新开启'));
 },[alarmList,alerts]);
 async function toggleAlerts(){
   try{
     if(alerts)await request('reminders',{alarms:[]});
     else await request('enableNotifications');
     localStorage.setItem('alerts',alerts?'off':'on');setAlerts(!alerts);fail('');
   }catch(e){fail(errorText(e));}
 }
 const task=items.find(t=>t.id===selected);
 const tasks=items.filter(t=>!t.data.deleted && t.data.kind==='task' && t.data.startDate<=date && t.data.status!=='canceled');
 const daySchedule=scheduleForDate(items,date);
 const course=items.find(t=>t.id===courseId);
 const active=tasks.filter(t=>t.data.status==='pending'||leaving.includes(t.id));
 const status=working?'正在同步':syncFailed?'同步失败 · 可重试':conflicts.length?'待处理冲突 '+conflicts.length+' 项':paired()&&queue.length?'待同步 '+queue.length+' 项':meta.synced&&paired()?'已同步':'同步与设备';
 function close(){
   if(document.querySelector('dialog.closing'))return;
   if(dirty.current && !confirm('放弃尚未保存的修改？'))return;
   const finish=()=>{dirty.current=false;show('');showCourse('');setCourseId('');fail('');};
   const dialog=document.querySelector('dialog[open]');
   if(!dialog||matchMedia('(prefers-reduced-motion: reduce)').matches)return finish();
   dialog.classList.add('closing');
   Promise.allSettled(dialog.getAnimations().map(a=>a.finished)).then(finish);
 }
 function go(next:string){nav(next);fail('');setMessage('');showCourse('');}
 function apply(fn:()=>void) {
   if(lock.current)return;
   try{lock.current=true;fn();fail('');refresh(x=>x+1);}catch(e){fail(errorText(e));}
   finally{lock.current=false;}
 }
 async function synchronize(){
   if(working)return;
   busy(true);setSyncFailed(false);fail('');setMessage('');
   try{await sync.sync();setMessage('同步完成');}catch(e){setSyncFailed(true);fail('同步失败 · '+errorText(e));}
   finally{busy(false);refresh(x=>x+1);}
 }
 useEffect(()=>{
   function back(){
     const preview=document.querySelector<HTMLDialogElement>('dialog.enlarge[open]');
     if(preview){preview.click();return true;}
     if(sheet||courseSheet){close();return true;}if(page!=='今日'){go('今日');return true;}if(tab==='待办'){setTab('安排');return true;}return false;}
   window.goBack=back;return ()=>{delete window.goBack;};
 },[page,tab,sheet,courseSheet]);
 useEffect(()=>{
   const mq=matchMedia('(prefers-color-scheme: dark)');const change=()=>setAppearance(theme);
   change();window.addEventListener('systemtheme',change);mq.addEventListener('change',change);localStorage.setItem('theme',theme);
   return ()=>{window.removeEventListener('systemtheme',change);mq.removeEventListener('change',change);};
 },[theme]);
 useEffect(()=>{
   const connection=()=>setOnline(navigator.onLine);
   window.addEventListener('online',connection);window.addEventListener('offline',connection);
   return ()=>{window.removeEventListener('online',connection);window.removeEventListener('offline',connection);};
 },[]);
 function openItem(item:Item){select(item.id);show('detail');showCourse('');fail('');}
 function create(){select('');show('new');showCourse('');fail('');}
 function openCourse(id:string){select('');show('');setCourseId(id);showCourse('detail');fail('');}
 function newCourse(){select('');show('');setCourseId('');showCourse('new');fail('');}

 function time(s:Date|string){return new Date(s).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});}
 const schedule=<section className="panel schedule"><header><h2>{date===localDay()?'今日安排':'安排'}</h2><small>{daySchedule.length} 项</small><Button className="tint add" icon="plus" onClick={()=>{select('');show('event');}}>新建安排</Button></header>
   {daySchedule.length?daySchedule.map(row=><button className={'event row'+(row.label==='课程'?' course':'')} key={row.id} onClick={()=>row.label==='课程'?openCourse(row.id):openItem(items.find(t=>t.id===row.id)!)}><span>{time(row.start)}–{time(row.end)}</span><b>{row.data.title}</b><small>{row.label}</small></button>):
   <Empty icon="today" title="这一天没有固定安排"><button onClick={()=>go('课程')}>查看课程</button></Empty>}</section>;
 const todo=<section className="panel todos"><header><h2>{date===localDay()?'今日待办':'待办'}</h2><small>{active.length} 项未完成</small><Button className="tint add" icon="plus" onClick={create}>新建待办</Button></header>
 {active.length===0?<Empty icon="tasks" title="暂无待办"><span>新建一项待办，记录截止和来源。</span></Empty>:quadrants.map((label,i)=>{
  const rows=active.filter(t=>group(t)===i).sort((a,b)=>priority(a.data).end-priority(b.data).end || a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
  return !!rows.length&&<div key={label}><h3 className={'group g'+i}>{label}<span>{rows.length}</span></h3>{rows.map(t=><div className={leaving.includes(t.id)?'row completed':'row'} key={t.id}>
   <input type="checkbox" disabled={leaving.includes(t.id)} aria-label={'完成 '+t.data.title} checked={leaving.includes(t.id)} onChange={()=>complete(t.id)}/>
   <button className="item" onClick={()=>openItem(t)}><b>{t.data.title}</b><small>{priority(t.data).overdue?'逾期 · ':''}{displayDue(t.data.due)}</small></button></div>)}</div>;
 })}
 {tasks.some(t=>t.data.status==='completed')&&<details><summary>已完成（{tasks.length-active.length}）</summary>{tasks.filter(t=>t.data.status==='completed').map(t=><button key={t.id} className="row" onClick={()=>openItem(t)}>{t.data.title}</button>)}</details>}</section>;
 const settings=page==='设置'||page==='我的',syncPage=page==='同步与设备';
 return <div className={'window'+(mobile?'':' has-titlebar')}>
 {!mobile&&<div className="titlebar" aria-hidden="true"><span className="titlebar-mark"><BrandMark size={14}/></span><span className="titlebar-name">dayGLANCE Next</span><span className="titlebar-hint">本地优先 · 日程与待办</span></div>}
 <div className={'shell '+(mobile?'mobile ':'')+(collapsed?'collapsed':'')}>
 <aside><div className="brand"><span className="brand-mark"><BrandMark size={20}/></span><b>dayGLANCE</b></div><nav aria-label="主导航">{pages.map((p,i)=><Button key={p} icon={icons[i]} title={p} aria-label={p} aria-current={page===p?'page':undefined} onClick={()=>go(p)}><span>{p}</span></Button>)}</nav>
 {!mobile&&<Button className="collapse" icon="menu" aria-label="折叠或展开导航" onClick={()=>collapse(!collapsed)}><span>折叠导航</span></Button>}</aside>
 {pull.indicator}<main key={page} ref={pull.main}>{page==='今日'?<>
 <header className="top"><div className="date"><button type="button" className="date-trigger" title="点击选择日期" aria-label="选择日期" onClick={()=>{const input=datePicker.current;if(!input)return;try{input.showPicker();}catch{input.focus();input.click();}}}><h1>{asDate(date).toLocaleDateString('zh-CN',{month:'long',day:'numeric'})}</h1><span>{asDate(date).toLocaleDateString('zh-CN',{weekday:'long'})}</span></button><input ref={datePicker} className="date-input" type="date" aria-label="选择日期" value={date} onChange={e=>{if(e.target.value)setDate(e.target.value);}}/></div>
 <div className="actions"><Button className="square" icon="prev" aria-label="前一天" onClick={()=>setDate(shift(date,-1))}/><Button className="square" icon="next" aria-label="后一天" onClick={()=>setDate(shift(date,1))}/><button onClick={()=>setDate(localDay())}>今天</button><Button className="primary" icon="import" onClick={()=>go('收件箱')}>导入通知</Button></div></header>
 {mobile&&<div className="segments"><button aria-pressed={tab==='安排'} onClick={()=>setTab('安排')}>安排</button><button aria-pressed={tab==='待办'} onClick={()=>setTab('待办')}>待办</button><Button icon="plus" onClick={()=>tab==='待办'?create():(select(''),show('event'))}>新增</Button></div>}
 <div className="columns" key={tab}>{(!mobile||tab==='安排')&&schedule}{(!mobile||tab==='待办')&&todo}</div></>:
 <><header className="top"><h1>{page}</h1></header>
 {page==='收件箱'?<Inbox shareCount={shareCount} store={store} changed={()=>refresh(x=>x+1)}/>:page==='历史'?<section className="panel prefs"><label>查询历史<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="标题或描述"/></label>{items.filter(t=>!t.data.deleted && (t.data.title+' '+(t.data.description??'')).includes(search)).map(t=><button className="row" key={t.id} onClick={()=>t.data.kind==='course'?openCourse(t.id):openItem(t)}>{t.data.title} · {t.data.status==='completed'?'已完成':t.data.status==='canceled'?'已取消':'未完成'} · {t.data.startDate}</button>)}</section>:settings?<section className="panel prefs">{mobile&&<Button icon="history" onClick={()=>go('历史')}>历史记录</Button>}<h2>外观</h2><label>主题<select aria-label="主题" value={theme} onChange={e=>setTheme(e.target.value)}><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label><hr/>{mobile&&<><h2>本机提醒</h2><p>打开应用时安排未来两周的课程与固定安排，以及有明确截止时刻的待办，最多 60 条。系统省电可能延迟通知。</p><button onClick={toggleAlerts}>{alerts?'关闭提醒':'开启提醒'}</button><hr/></>}<AiSettings/><hr/><h2>数据同步</h2><Button icon="sync" onClick={()=>go('同步与设备')}>同步与设备</Button></section>:
 syncPage?<section className="panel prefs"><Transfer cloud={cloud} store={store} theme={theme} onTheme={setTheme} changed={()=>refresh(x=>x+1)}/><hr/><details><summary>高级 · 本机同步测试</summary><p>本机回环 · 47286</p><label>设备 ID<input readOnly value={meta.device} onFocus={e=>e.target.select()}/></label>
 <form onSubmit={e=>{e.preventDefault();apply(()=>{pair(code);setCode('');setMessage('已配对，可开始同步');});}}><label>本次配对码<input type="password" autoComplete="off" value={code} onChange={e=>setCode(e.target.value)}/></label><button disabled={working||!code}>使用配对码</button></form>
 <Button icon="sync" className="primary" disabled={working||!paired()||cloud.enabled} onClick={synchronize}>本机测试同步</Button><p role="status" aria-busy={working}>{status} · 游标 {meta.cursor}</p></details>
 {conflicts.map(c=>{const item=items.find(t=>t.id===c.entity),pending=queue.find(op=>op.resolve===c.id);
 return <article key={c.id} className="conflict"><h3>{item?.data.title} · {isDeadlineConflict(c)?'截止冲突':'变更冲突'}</h3>
 {isDeadlineConflict(c)&&item?<><p>共同截止　{displayDue(c.original?.due??null)}</p>
 <p>当前记录　{displayDue(c.current.due)}<br/>另一端提议　{displayDue(c.proposed.due)}</p>
 {(['current','proposed'] as const).map(side=><button key={side} disabled={working||!!pending} onClick={()=>apply(()=>store.choose(c.id,side,item.rev))}>采用{side==='current'?'当前值':'提议值'} · {displayDue(side==='current'?(pending?.before?.due??item.data.due):c.proposed.due)}</button>)}
 {pending&&<p>已选择 {displayDue(pending.patch.due??null)}，等待同步</p>}</>:<p>双方记录已保留。此类冲突的处理界面开发中。</p>}</article>})}</section>:
 page==='课程'?<CoursePage items={items} onOpen={openCourse} onNew={newCourse}/>:<section className="panel"><Empty icon={icons[pages.indexOf(page)]??'inbox'} title={page+'功能开发中'}><span>{page==='收件箱'?'通知导入与识别将在后续阶段开放。':'历史记录页面将在后续阶段开放。'}</span></Empty></section>}</>}
 {message&&<p role="status" className="notice">{message}</p>}{error&&!sheet&&<p role="alert" className="error">{error}</p>}</main>
 <footer><span className="saved">{items.length?'本地已保存':'本地数据库就绪'}</span><button onClick={()=>go('同步与设备')}>{online?'网络在线':'网络离线'} · {cloud.status||status}<Icon name="next"/></button></footer>
 {sheet&&<Sheet title={sheet==='new'?'新建待办':sheet==='event'?'新建安排':sheet==='edit'?'编辑事务':'事务详情'} close={close}>
 {sheet==='detail'&&task?<div className="form"><h2>{task.data.title}</h2><p>{task.data.kind==='event'?'固定事件':'待办'} · {task.data.status==='completed'?'已完成':task.data.status==='canceled'?'已取消':'未完成'}</p><div className="when">{task.data.kind==='event'?<><strong>{[task.data.start,task.data.end].map(t=>new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false})).join(' — ')}</strong><div>{task.data.location}</div></>:<>开始 {task.data.startDate} · {displayDue(task.data.due)}</>}</div>
 <p>{task.data.description}</p><details><summary>来源摘录</summary>{store.sources(task.id).length?store.sources(task.id).map(s=><blockquote key={s.id}><small>{s.name}</small><p>{s.excerpt}</p></blockquote>):<p>没有关联文字</p>}</details>

 <small>创建 {new Date(task.created).toLocaleString()}<br/>更新 {new Date(task.updated).toLocaleString()}</small><button className="primary" onClick={()=>show('edit')}>编辑事务</button><button onClick={()=>apply(()=>store.edit(task.id,{status:task.data.status==='pending'?'completed':'pending'}))}>{task.data.status==='pending'?'标记完成':'恢复未完成'}</button><button onClick={()=>apply(()=>store.edit(task.id,{status:'canceled'}))}>取消事务</button></div>:
 <EntryEditor key={sheet+selected} task={sheet==='edit'?task:undefined} date={date} kind={sheet==='event'?'event':'task'} dirty={()=>{dirty.current=true;}} save={data=>apply(()=>{
  if(sheet==='new'||sheet==='event'){select(store.create(data));setTab(data.kind==='task'?'待办':'安排');}
  else if(task){const patch=Object.fromEntries(Object.entries(data).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(task.data[key as keyof typeof task.data])));if(Object.keys(patch).length)store.edit(task.id,patch);}
  dirty.current=false;show('detail');
 })}/>}
 {error&&<p className="error" role="alert">{error}</p>}</Sheet>}
 {courseSheet&&<Sheet title={courseSheet==='new'?'添加课程':courseSheet==='edit'?'编辑课程':'课程详情'} close={close}>
 {courseSheet==='detail'&&course?<div className="form"><h2>{course.data.title}</h2><p>课程 · {(course.data as Course).location||'未填写教室'}</p><dl><dt>上课时间</dt><dd>{WEEKDAYS[(course.data as Course).weekday-1]} {(course.data as Course).startTime}–{(course.data as Course).endTime}</dd><dt>教师</dt><dd>{(course.data as Course).teacher||'未填写'}</dd><dt>生效日期</dt><dd>{(course.data as Course).startDate} 至 {(course.data as Course).effectiveUntil||'长期'}</dd><dt>上课周次</dt><dd>{weeksLabel(course.data as Course)||'每周'}</dd></dl>
 <p className="hint">课程按星期每周重复，已自动加入对应日期的今日安排。</p><button className="primary" onClick={()=>showCourse('edit')}>编辑课程</button><button onClick={()=>apply(()=>{store.edit(course.id,{deleted:true});close();})}>删除课程</button></div>:
 <CourseEditor key={courseSheet+courseId} course={courseSheet==='edit'?course:undefined} date={date} dirty={()=>{dirty.current=true;}} submitLabel={courseSheet==='edit'?'保存修改':'保存课程'} save={data=>apply(()=>{
  if(courseSheet==='new'){setCourseId(store.create(data));showCourse('detail');}
  else if(course){const patch=Object.fromEntries(Object.entries(data).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(course.data[key as keyof typeof course.data])));if(Object.keys(patch).length)store.edit(course.id,patch);showCourse('detail');}
  dirty.current=false;
 })}/>} {error&&<p role="alert" className="error">{error}</p>}</Sheet>}</div></div>;
}
