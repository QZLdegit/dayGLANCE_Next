import {useEffect,useRef,useState} from 'react';
import type {Store} from '../database/store.ts';
import {CloudSync,type Review,type Remote} from '../sync/cloud.ts';
import {request} from './platform';

function remote(passphrase:string):Remote{
 return {
   async read(own){
     const result=await request('readSlot',{own,passphrase});
     return result.empty?null:result.text;
   },
   async write(text){await request('sendPack',{text,passphrase});}
 };
}
function reason(e:unknown){
 const s=(e as Error).message?.split('Error: ').pop()||'请稍后重试';
 return /fetch failed|timeout|network|超时/i.test(s)?'网络不可用，本地修改已保留':s;
}
export type Cloud=ReturnType<typeof useCloud>;
export function useCloud(store:Store,theme:string,revision:string,editing:boolean){
 const [engine]=useState(()=>new CloudSync(store));
 const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[ready,setReady]=useState(false);
 const [message,setMessage]=useState(''),[failed,setFailed]=useState(false),[last,setLast]=useState('');
 const [reviews,setReviews]=useState<Review[]>([]);
 const derived=useRef(false);
 const key=useRef(''),locked=useRef(false),again=useRef(false);
 const blocked=()=>!!document.querySelector('dialog[open] form')||document.hidden;
 function fail(e:unknown){
   const msg=reason(e);
   setFailed(true);setMessage(msg.includes('口令不正确')?msg+'。已停止写入。若有旧口令，请先关闭自动同步，在高级选项填入旧口令后再开启。':msg);
 }
 useEffect(()=>{
   request('autoKey').then(async({key:value})=>{
     if(!value&&localStorage.getItem('davAuto')!=='off'&&(await request('davStatus')).saved){
       value=(await request('syncSeed')).key;derived.current=true;
     }
     key.current=value||'';setEnabled(!!value);
   }).catch(fail).finally(()=>setReady(true));
 },[]);
 async function run(password='',enable=false){
   if(locked.current){again.current=true;return;}
   if(blocked())return;

   locked.current=true;setBusy(true);setMessage('正在同步…');setFailed(false);
   try{
     const phrase=key.current||password||(await request('syncSeed')).key;
     const dav=remote(phrase);
     if(enable||derived.current){
       await engine.verify(dav,phrase);
       await request('setAutoKey',{key:phrase});
       derived.current=false;localStorage.removeItem('davAuto');key.current=phrase;setEnabled(true);
     }
     const result=await engine.cycle(dav,phrase,theme,()=>!blocked());
     setReviews(result.reviews);
     const stamp=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
     setLast(stamp);
     setMessage(result.reviews.length?'请先处理冲突，再发送本机修改':stamp+' 同步完成 · '+(result.received?'接收 '+result.received+' 项':'无新事项')+(result.sent?'，已发送本机更新':''));
   }catch(e){fail(e);}
   finally{
     setBusy(false);locked.current=false;
     if(!key.current)engine.reset();
     if(again.current){again.current=false;if(key.current&&!blocked())void run();}
   }
 }
 async function disable(){
   if(locked.current)return;
   locked.current=true;setBusy(true);
   try{
     await request('setAutoKey',{key:''});derived.current=false;localStorage.setItem('davAuto','off');key.current='';engine.reset();setEnabled(false);
     setMessage('已关闭自动同步，并移除本机保存的同步口令');setLast('');setFailed(false);setReviews([]);
   }catch(e){fail(e);}finally{locked.current=false;setBusy(false);}
 }
 function choose(r:Review,other:boolean){
   if(locked.current)return;
   try{
     engine.resolve(r,other);setReviews(prev=>prev.filter(row=>row.id!==r.id));
     setMessage('选择已保存在本机，请点击立即同步发送');if(key.current)void run();
   }catch(e){fail(e);}
 }
 const latest=useRef(run);latest.current=run;
 useEffect(()=>{
   if(!enabled)return;
   let timer=0;
   const resume=()=>{
     window.clearTimeout(timer);
     if(!blocked())timer=window.setTimeout(()=>{if(!locked.current)void latest.current();},360);
   };
   if(!locked.current)resume();
   const interval=window.setInterval(()=>{if(!blocked()&&!locked.current)void latest.current();},60000);
   document.addEventListener('visibilitychange',resume);
   window.addEventListener('dayresume',resume);
   window.addEventListener('focus',resume);
   window.addEventListener('online',resume);
   return ()=>{
     clearInterval(interval);clearTimeout(timer);
     document.removeEventListener('visibilitychange',resume);
     window.removeEventListener('dayresume',resume);
     window.removeEventListener('focus',resume);
     window.removeEventListener('online',resume);
   };
 },[enabled]);
 useEffect(()=>{
   if(!key.current||editing)return;
   const timer=window.setTimeout(()=>{if(!blocked()&&key.current)void latest.current();},1400);
   return ()=>clearTimeout(timer);
 },[revision,editing]);
 const status=busy?'正在同步…':reviews.length?'待核对 '+reviews.length+' 项':failed?'同步失败 · 重试':last?'已同步 '+last:enabled?'自动同步已开启':'';
 return {enabled,busy,ready,failed,message,status,reviews,run,disable,choose};
}
