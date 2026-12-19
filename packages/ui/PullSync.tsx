import React,{useEffect,useRef,useState} from 'react';
import type {Cloud} from './useCloud';

// Track one vertical gesture only when the main scroller is already at its top.
export function usePullSync(mobile:boolean,page:string,cloud:Cloud,open:()=>void){
 const main=useRef<HTMLElement>(null),[distance,setDistance]=useState(0),[notice,show]=useState('');
 const current=useRef({cloud,open});current.current={cloud,open};
 useEffect(()=>{
   const el=main.current;
   if(!mobile||!el)return;
   let start:Touch|undefined,amount=0;
   function cancel(){start=undefined;amount=0;setDistance(0);}
   function down(e:TouchEvent){
     cancel();
     if(el!.scrollTop>0||e.touches.length!==1||current.current.cloud.busy||document.querySelector('dialog[open]'))return;
     if((e.target as Element).closest('input,textarea,select,[contenteditable],.timetable-wrap'))return;
     start=e.touches[0];
   }
   function move(e:TouchEvent){
     if(!start)return;
     const touch=e.touches[0],dy=touch.clientY-start.clientY,dx=Math.abs(touch.clientX-start.clientX);
     if(e.touches.length!==1||el!.scrollTop>0||dy<0||(dx>10&&dx>dy)){cancel();return;}
     if(dy<7){amount=0;setDistance(0);return;}
     if(e.cancelable)e.preventDefault();
     amount=Math.min(dy,145);setDistance(amount);
   }
   async function up(){
     const trigger=amount>=76;
     cancel();if(!trigger)return;
     const {cloud,open}=current.current;
     if(!cloud.enabled){open();show('点击开启自动同步，无需设码');return;}
     show('正在同步…');await cloud.run();show('result');
   }
   el.addEventListener('touchstart',down,{passive:true});
   el.addEventListener('touchmove',move,{passive:false});
   el.addEventListener('touchend',up);
   el.addEventListener('touchcancel',cancel);
   return ()=>{el.removeEventListener('touchstart',down);el.removeEventListener('touchmove',move);el.removeEventListener('touchend',up);el.removeEventListener('touchcancel',cancel);};
 },[mobile,page]);
 useEffect(()=>{
   if(!notice||notice==='正在同步…')return;
   const t=setTimeout(()=>show(''),2600);return ()=>clearTimeout(t);
 },[notice]);
 const label=distance?(distance>=76?'松开同步':'下拉同步'):notice==='result'?cloud.message:notice;
 return {main,indicator:label?<div className="pull-sync" role="status" aria-busy={cloud.busy} style={{transform:'translateY('+Math.round(distance*.3)+'px)'}}>{label}</div>:null};
}
