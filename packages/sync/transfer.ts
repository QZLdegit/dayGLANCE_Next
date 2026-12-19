import {check,uuid,validate,type Entry} from '../core/model.ts';
import type {Store} from '../database/store.ts';

export type Difference={id:string;data:Entry;previous?:Entry;selected:boolean};
const utf8=new TextEncoder();
function base64(bytes:Uint8Array){
 let s='';
 for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(s);
}
function bytes(s:string){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
async function key(password:string,salt:Uint8Array<ArrayBuffer>){
 check(password.length>=8,'请设置至少 8 位的同步口令');
 const material=await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:210000},material,
   {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
// A portable exchange never advances the server cursor or acknowledges the outbox.
export function publicEntry(data:Entry):Entry{
 const clean={...data,sources:[],description:''};
 if(clean.due?.precision==='unknown')clean.due={precision:'unknown',raw:'期限待核实'};
 return clean;
}
export function retainPrivate(data:Entry,previous:Entry):Entry{
 const result={...data,sources:previous.sources,description:previous.description};
 if(previous.due?.precision==='unknown'&&data.due?.precision==='unknown')result.due=previous.due;
 return result;
}
export async function pack(store:Store,password:string,theme:string,remote=false,clocks?:Record<string,Record<string,number>>){
 const items=store.items().map(({id,data})=>({id,data:remote?publicEntry(data):data}));
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const data=utf8.encode(JSON.stringify({items,theme,remote,clocks,created:new Date().toISOString()}));
 const body=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(password,salt),data);
 return JSON.stringify({format:'dayglance-1',iv:base64(iv),salt:base64(salt),body:base64(new Uint8Array(body))});
}
export async function unpack(text:string,password:string){
 const envelope=JSON.parse(text);
 check(envelope.format==='dayglance-1','请选择 dayGLANCE 加密同步包');
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(envelope.iv)},
   await key(password,bytes(envelope.salt)),bytes(envelope.body)).catch(()=>{throw Error('口令不正确或同步包已损坏');});
 const packet=JSON.parse(new TextDecoder().decode(plain));
 const {items,theme}=packet;
 check(Array.isArray(items)&&['light','dark','system'].includes(theme),'同步包格式不正确');
 const seen=new Set<string>();
 for(const item of items){
   const {id,data}=item;
   check(uuid(id)&&!seen.has(id),'同步包中的事务标识无效或重复');
   seen.add(id);
   validate(data);
 }
 return packet as {items:{id:string;data:Entry}[];theme:string;remote:boolean;created:string;clocks?:Record<string,Record<string,number>>};
}
export async function preview(store:Store,text:string,password:string){
 const {items,theme,remote,created}=await unpack(text,password);
 const current=new Map(store.items().map(t=>[t.id,t.data]));
 const changes:Difference[]=[];
 for(const {id,data} of items){
   const previous=current.get(id);
   if(previous?.deleted||(!previous&&data.deleted))continue;
   if(previous){
     check(previous.kind===data.kind,'同一标识的事务类型不同');
     if(remote)Object.assign(data,retainPrivate(data,previous));
     if(Object.entries(data).every(([k,v])=>JSON.stringify(v)===JSON.stringify(previous[k as keyof Entry])))continue;
   }
   changes.push({id,data,previous,selected:!previous});
 }
 return {changes,theme,created};
}
