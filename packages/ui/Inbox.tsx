import React,{useEffect,useState} from 'react';
import {parseCandidates,recognitionPrompt,type Candidate} from '../core/recognition.ts';
import {classOptions} from '../core/messageTime.ts';
import {validate,displayDue,localDay} from '../core/model.ts';
import type {Store,Item} from '../database/store.ts';
import {mobile,request} from './platform';
import {EntryEditor} from './EntryEditor';

export function AiSettings(){
 const [base,B]=useState(''),[model,M]=useState(''),[key,K]=useState(''),[has,H]=useState(false),[message,S]=useState(''),[busy,W]=useState(false);
 useEffect(()=>{request('config').then(c=>{B(c.base);M(c.model);H(c.hasKey);}).catch(()=>S('读取模型配置失败'));},[]);
 async function run(test:boolean){W(true);S('');try{await request('save',{base,model,key});H((await request('config')).hasKey);K('');S(test?(await request('test')).message:'已保存配置');}catch(e){S((e as Error).message);}finally{W(false);}}
 return <section><h2>截图识别模型</h2><p>使用支持图片输入的 OpenAI 兼容 Chat Completions 接口。连接测试也会发送一张合成图片，可能产生少量费用。</p>
 <label>API Base URL<input placeholder="https://服务地址/v1" value={base} onChange={e=>B(e.target.value)}/></label>
 <label>模型名称<input value={model} onChange={e=>M(e.target.value)}/></label>
 <label>API Key<input type="password" autoComplete="off" placeholder={has?'已加密保存，留空保留':'本机免密模型可留空'} value={key} onChange={e=>K(e.target.value)}/></label>
 <button disabled={busy} onClick={()=>run(false)}>保存模型配置</button><button disabled={busy} onClick={()=>run(true)}>测试图片连接</button>
 <p role="status" aria-busy={busy}>{busy?'正在连接…':message}</p><p>图片仅发送到您配置的模型服务，不上传同步服务器。第三方可能有独立的数据保留政策，请确认后再导入私人截图。</p></section>;
}
export function Inbox({store,changed,shareCount}:{shareCount:number;store:Store;changed:()=>void}){
 const [images,I]=useState<string[]>([]),[names,N]=useState<string[]>([]),[candidates,C]=useState<Candidate[]>([]),[editing,E]=useState('');
 const [reference,R]=useState(''),[zone,Z]=useState('Asia/Shanghai'),[busy,W]=useState(false),[message,S]=useState(''),[inputKey,F]=useState(0);
 useEffect(()=>()=>{request('cancel');},[]);
 useEffect(()=>{
  if(mobile)request('shared').then(r=>{if(r.count){I([]);C([]);E('');request('previewPhotos').then(v=>I(v.images)).catch(()=>S('预览失败，请重新选择'));N(Array.from({length:r.count},(_,i)=>'分享图片 '+(i+1)));}}).catch(e=>S(e.message));
 },[shareCount]);
 async function pick(){
   try{const r=await request('photos');if(!r.canceled){I([]);request('previewPhotos').then(v=>I(v.images)).catch(()=>S('预览失败，请重新选择'));N(Array.from({length:r.count},(_,i)=>'相册图片 '+(i+1)));S('');}}
   catch(e){S((e as Error).message);}
 }
 const [activeImage,setActiveImage]=useState(0);
 const [zoom,ZM]=useState(''),[seconds,T]=useState(0);
 useEffect(()=>{
  if(!busy)return;
  const then=Date.now();T(0);
  const timer=setInterval(()=>T(Math.floor((Date.now()-then)/1000)),1000);
  return ()=>clearInterval(timer);
 },[busy]);
 useEffect(()=>{
  function paste(e:ClipboardEvent){
   const files=e.clipboardData?.files;
   if(files?.length&&!busy&&!candidates.length&&!mobile){e.preventDefault();void select(files);}
  }
  document.addEventListener('paste',paste);
  return ()=>document.removeEventListener('paste',paste);
 });
 function clear(){setActiveImage(0);I([]);N([]);ZM('');F(x=>x+1);}
 function time(v:string|null){
   if(!v||!Number.isFinite(Date.parse(v)))return '待补充';
   const d=new Date(v);
   return d.toLocaleDateString('zh-CN',{timeZone:zone,month:'long',day:'numeric',weekday:'short'})+' '+d.toLocaleTimeString('zh-CN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:false});
 }
 async function select(files:FileList|null){
  if(!files?.length||busy||candidates.length)return;
  S('');try{
   if(images.length+files.length>8)throw Error('每批最多 8 张图片');
   const batch=Array.from(files);
   const values=await Promise.all(batch.map(f=>{if(!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>10*1024*1024)throw Error('支持 PNG/JPEG/WebP，单图最多 10 MB');return new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(Error('读取图片失败'));r.readAsDataURL(f);});}));
   I(old=>old.concat(values));N(old=>old.concat(batch.map(f=>f.name)));
  }catch(e){S((e as Error).message);}finally{F(x=>x+1);}
 }
 async function recognize(){try{new Intl.DateTimeFormat("zh-CN",{timeZone:zone});}catch{S("请检查规划时区");return;}const started=performance.now();W(true);S('');C([]);try{
  const result=await request('recognize',{images:mobile?[]:images,prompt:recognitionPrompt(reference,zone)});
  const list=parseCandidates(result.content,images.length,reference,zone);if(mobile&&!list.length)clear();C(list);S(list.length?'请核对后保存 · 用时 '+((performance.now()-started)/1000).toFixed(1)+' 秒':'未识别到事项，可重新导入。');
 }catch(e){if(mobile)clear();S((e as Error).message);}finally{W(false);}}
 function timingHint(c:Candidate){
  if(!c.timing)return null;
  const options=c.timing.weekOnly&&c.data.kind==='task'?classOptions(store.items(),c.data,c.timing):[];
  return <div className="time-hint">
   <strong>{c.timing.caption}</strong>
   {c.timing.weekOnly&&c.data.kind==='task'&&<small>通知没有指定具体时段，按待办保存。{options.length?'如确认随堂进行，可选课表时段。':''}</small>}
   {options.map(row=><button key={row.id} onClick={()=>{
    const iso=(d:Date)=>d.toISOString().replace('.000Z','Z');
    C(cs=>cs.map(x=>x.id===c.id?{...x,data:{...x.data,kind:'event',startDate:localDay(row.start),
      start:iso(row.start),end:iso(row.end),due:null,location:x.data.location||row.data.location}}:x));
    S('已选用课表时间，请核对后保存');
   }}>选用 {time(row.start.toISOString())} – {time(row.end.toISOString()).slice(-5)} · {row.data.title}</button>)}
  </div>;
 }
 function confirm(){const selected=candidates.filter(c=>c.checked);const saved=new Set<string>();try{
  for(const c of selected){
   if(c.data.kind==='event'&&(!c.data.start||!c.data.end||!(Date.parse(c.data.start)<Date.parse(c.data.end)))){
    E(c.id);S(!c.data.start?'请补充开始时间':!c.data.end?'请补充结束时间':'结束须晚于开始，请检查日期和时刻');return;
   }
   validate(c.data);
  }
  for(const c of selected){store.create(c.data);saved.add(c.id);}
  if(saved.size===candidates.length)clear();
  S('已保存 '+saved.size+' 项到正式本地数据库');changed();
 }catch(e){S('尚未全部保存：'+(e as Error).message+'。请编辑候选。');}
 finally{C(cs=>cs.filter(c=>!saved.has(c.id)));}}
 useEffect(()=>{if(editing)document.querySelector('main')?.scrollTo(0,0);},[editing]);
 const candidate=candidates.find(c=>c.id===editing);
 return <section className={'panel prefs inbox'+(candidates.length?' reviewing':'')} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!mobile)void select(e.dataTransfer.files);}}>
 <div className="image-side"><h2>截图识别</h2>
 {zoom&&<dialog ref={el=>{if(el&&!el.open)el.showModal();}} className="enlarge" onCancel={()=>ZM('')} onClick={()=>ZM('')}><button>关闭预览</button><img src={zoom} alt="截图预览"/></dialog>}
 {!candidates.length&&!busy&&(mobile?<button onClick={pick}>从相册选择截图</button>:<label className="dropzone">拖入截图 · Ctrl+V 粘贴 · 点击选择
 <small>最多 8 张，确认后才保存事项。原图仅临时使用。</small><input aria-label="截图" key={inputKey} type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e=>select(e.target.files)}/></label>)}
 <div className="thumbs">{names.map((n,i)=><div key={i}>{images[i]?<button title={n} onClick={()=>{setActiveImage(i);ZM(images[i]);}}><img src={images[i]} alt={'图片 '+(i+1)}/>{i+1}</button>:n}
 {!busy&&!candidates.length&&<button aria-label={'移除图片 '+(i+1)} onClick={async()=>{
  if(mobile)try{await request('removePhoto',{index:i});}catch{S('移除失败，请重新选择');return;}
  setActiveImage(0);I(old=>old.filter((_,k)=>k!==i));N(old=>old.filter((_,k)=>k!==i));
 }}>×</button>}</div>)}</div>
 {!!candidates.length&&images[0]&&<button className="source-view" onClick={()=>ZM(images[activeImage]||images[0])}><img src={images[activeImage]||images[0]} alt="选中截图"/></button>}</div><div className="review-side">
 {!candidates.length&&!busy&&<>
 <label>消息参考日期（已确认时填写）<input type="date" value={reference} onChange={e=>R(e.target.value)}/></label>
 <small>默认按聊天时间推算发送日。旧截图可在上方填写实际发送日期。</small>
 <label>规划时区<input value={zone} onChange={e=>Z(e.target.value)}/></label>
 <button className="primary" disabled={busy||!images.length} onClick={recognize}>联合识别</button></>}
 {busy&&<button onClick={()=>{clear();void request('cancel');}}>取消识别</button>}<p role="status" aria-busy={busy}>{busy?'正在识别 · '+seconds+' 秒':message}</p>
 {candidate?<><h3>修改候选，不会直接入库</h3><label>事项类型<select value={candidate.data.kind} onChange={e=>{const kind=e.target.value as 'task'|'event';C(cs=>cs.map(c=>c.id===editing?{...c,data:{...c.data,kind,start:null,end:null,due:kind==='event'?null:c.data.due} as any}:c));}}><option value="task">待办</option><option value="event">固定安排</option></select></label>
  <details><summary>编辑来源</summary>{candidate.data.sources.map((source,i)=><div key={source.id}><label>来源归属 {i+1}<input value={source.name} onChange={e=>C(cs=>cs.map(c=>c.id===editing?{...c,data:{...c.data,sources:c.data.sources.map(s=>s.id===source.id?{...s,name:e.target.value}:s)}}:c))}/></label><label>来源文字 {i+1}<textarea value={source.excerpt} onChange={e=>C(cs=>cs.map(c=>c.id===editing?{...c,data:{...c.data,sources:c.data.sources.map(s=>s.id===source.id?{...s,excerpt:e.target.value}:s)}}:c))}/></label></div>)}</details>
 <EntryEditor key={candidate.id+candidate.data.kind} task={{id:candidate.id,data:candidate.data} as Item} date={candidate.data.startDate} kind={candidate.data.kind==='event'?'event':'task'} dirty={()=>{}} submitLabel="更新候选" save={data=>{C(cs=>cs.map(c=>c.id===editing?{...c,data:{...data,sources:c.data.sources}}:c));E('');S('候选已更新，请确认保存');}}/><button onClick={()=>E('')}>返回候选列表</button></>:
 candidates.map(c=><article key={c.id} className="review"><label><input type="checkbox" checked={c.checked} onChange={e=>C(cs=>cs.map(x=>x.id===c.id?{...x,checked:e.target.checked}:x))}/>{c.data.title}</label>
 {timingHint(c)}
 <strong>{c.data.kind==='event'?time(c.data.start)+' — '+time(c.data.end):displayDue(c.data.due)}</strong>
 <p>{c.data.kind==='event'?'固定安排':'待办'} · {c.data.importance==='important'?'重要':'普通'} {c.data.location}</p>
 {c.data.kind==='event'&&(!c.data.start||!c.data.end)&&<b>请补充{!c.data.start?'开始':''}{!c.data.end?'结束':''}时间</b>}
 {/矛盾|冲突|不一致/.test(c.notes)&&<b>日期信息有冲突，请核对原文</b>}
 <details><summary>说明与来源 · 图片 {c.data.sources.map(s=>s.input).join('、')}</summary><p>{c.data.description}</p>
 {c.data.sources.map(s=><blockquote key={s.id}><small>图片 {s.input} · {s.name}</small><p>{s.excerpt}</p></blockquote>)}</details>
 <button onClick={()=>{S('');E(c.id);}}>修改候选</button><button onClick={()=>{if(candidates.length===1)clear();C(cs=>cs.filter(x=>x.id!==c.id));}}>丢弃此项</button></article>)}
 {!!candidates.length&&!editing&&<><button className="primary" disabled={!candidates.some(c=>c.checked)} onClick={confirm}>确认并保存所选事项</button><button onClick={()=>{C([]);clear();S('');}}>丢弃全部</button></>}
 </div></section>;
}
