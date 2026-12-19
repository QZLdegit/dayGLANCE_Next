import React,{useEffect,useRef} from 'react';
import {Icon} from './icons';
export function Empty({icon,title,children}:{icon:string;title:string;children?:React.ReactNode}){
 return <div className="empty"><span className="empty-icon"><Icon name={icon}/></span><strong>{title}</strong>{children}</div>;
}
export function Sheet({title,close,children}:{title:string;close:()=>void;children:React.ReactNode}){
 const ref=useRef<HTMLDialogElement>(null),startedOutside=useRef(false);
 function outside(e:React.MouseEvent<HTMLDialogElement>){
  const r=e.currentTarget.getBoundingClientRect();
  return e.target===e.currentTarget&&(e.clientX<r.left||e.clientX>=r.right||e.clientY<r.top||e.clientY>=r.bottom);
 }
 useEffect(()=>{const dialog=ref.current!,trigger=document.activeElement as HTMLElement;dialog.showModal();return ()=>{dialog.close();trigger?.focus();};},[]);
 return <dialog ref={ref}
  onPointerDown={e=>{startedOutside.current=outside(e);}}
  onClick={e=>{if(startedOutside.current&&outside(e))close();startedOutside.current=false;}} aria-labelledby="sheet-title" onCancel={e=>{e.preventDefault();close();}}>
  <header className="sheet-head"><h2 id="sheet-title">{title}</h2><button className="square" aria-label="关闭" onClick={close}><Icon name="close"/></button></header>{children}</dialog>;
}
export function Button({icon,children,...props}:React.ButtonHTMLAttributes<HTMLButtonElement>&{icon?:string}){
 return <button {...props}>{icon && <Icon name={icon}/ >}{children}</button>;
}
