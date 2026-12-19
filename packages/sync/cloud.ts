import {check,uuid,validate,type Entry} from '../core/model.ts';
import type {Store} from '../database/store.ts';
import {pack,unpack,publicEntry,retainPrivate} from './transfer.ts';

// A device advances only its own counter. Wall clock differences never decide a conflict.
type Clock=Record<string,number>;
type Mark={view:string;clock:Clock};
type Marks=Record<string,Mark>;
type Packet=Awaited<ReturnType<typeof unpack>>;
export type Review={id:string;local:Entry;incoming:Entry;clock:Clock};
export type Remote={
 read:(own:boolean)=>Promise<string|null>;
 write:(text:string)=>Promise<void>;
};
function canonical(v:any):string{
 return JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)
   ?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
}
function signature(data:Entry){return canonical(publicEntry(data));}
function covers(a:Clock,b:Clock){return Object.entries(b).every(([key,n])=>(a[key]||0)>=n);}
function join(a:Clock,b:Clock){
 const clock={...a};
 for(const [device,n] of Object.entries(b))clock[device]=Math.max(n,clock[device]||0);
 return clock;
}
function tick(clock:Clock,device:string){return {...clock,[device]:(clock[device]||0)+1};}
function marks(store:Store):Marks{return JSON.parse(store.db.query('davState')[0]?.body??'{}');}
function stamp(state:Marks){return ['saveDavState',JSON.stringify(state)] as ['saveDavState',string];}
function packetKey(packet:Packet){
 return canonical(packet.items.map(({id,data})=>[id,signature(data),packet.clocks?.[id]]).sort(([a],[b])=>String(a).localeCompare(String(b))));
}
async function decode(text:string|null,key:string){
 if(text===null)return null;
 const packet=await unpack(text,key);
 check(packet.remote,'云端文件不属于双端同步，请先检查文件');
 for(const {id} of packet.items){
   if(packet.clocks){
     const v=packet.clocks[id];
     check(v&&Object.keys(v).length>0&&Object.entries(v).every(([k,n])=>uuid(k)&&Number.isSafeInteger(n)&&n>0),'云端版本信息无效');
   }
 }
 return packet;
}
export class CloudSync{
 private store:Store;
 private own?:Packet|null;
 private peer?:Packet|null;
 private peerText?:string|null;
 private legacyPeer():Clock{
   const salt=atob(JSON.parse(this.peerText!).salt);
   const id=Array.from(salt,c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('')
     .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
   return {[id]:1};
 }
 private key='';
 private active=false;
 constructor(store:Store){this.store=store;}
 reset(){this.own=undefined;this.peerText=undefined;this.peer=undefined;this.key='';}
 // Check both existing files before enabling or publishing with a new passphrase.
 async verify(remote:Remote,key:string){
   check(key.length>=8,'请输入至少 8 位的同步口令');
   const own=await decode(await remote.read(true),key);
   const text=await remote.read(false);
   const peer=await decode(text,key);
   this.key=key;this.own=own;this.peer=peer;this.peerText=text;
 }
 async cycle(remote:Remote,key:string,theme:string,canApply=()=>true){
   check(!this.active,'正在同步，请稍候');
   this.active=true;
   try{
     if(this.key!==key||this.own===undefined)await this.verify(remote,key);
     else{
       const text=await remote.read(false);
       if(text!==this.peerText){this.peer=await decode(text,key);this.peerText=text;}
     }
     check(canApply(),'正在编辑，关闭面板后再同步');
     const store=this.store,device=store.meta().device;
     const state=marks(store),before=canonical(state);
     const local=new Map(store.items().map(row=>[row.id,row.data]));
     const initial=new Map(local);
     const reviews=new Map<string,Review>();
     for(const [id,data] of local){
       const view=signature(data),last=state[id];
       if(last?.view!==view)state[id]={view,clock:tick(last?.clock??{},device)};
     }
     // A previous installation may have uploaded changes before this local profile existed.
     for(const packet of [this.own,this.peer]){
       if(!packet)continue;
       for(const row of packet.items){
         const {id}=row,other=publicEntry(row.data),old=local.get(id);
         const incoming=old?retainPrivate(other,old):other;
         const view=signature(incoming),current=state[id];
         const clock=packet.clocks?.[id]??(packet===this.peer?this.legacyPeer():undefined);
         if(!old){
           if(other.deleted)continue;
           local.set(id,incoming);
           state[id]={view,clock:clock??tick({},device)};
           continue;
         }
         check(old.kind===other.kind,'同一标识的事项类型不一致');
         if(current.view===view){
           if(clock)current.clock=join(current.clock,clock);
           continue;
         }
         if(!clock&&packet===this.own)continue; // v1 was this device's outgoing snapshot
         if(clock&&covers(current.clock,clock)&&!covers(clock,current.clock))continue;
         if(clock&&covers(clock,current.clock)&&!covers(current.clock,clock)&&!old.deleted){
           local.set(id,incoming);state[id]={view,clock};reviews.delete(id);
         }else{
           reviews.set(id,{id,local:old,incoming,clock:join(current.clock,clock??{})});
         }
       }
     }
     const rows=[...local].filter(([id,data])=>initial.get(id)!==data).map(([id,data])=>({id,data,previous:initial.get(id)}));
     if(rows.length||before!==canonical(state))store.importReviewed(rows,[stamp(state)]);
     const clocks=Object.fromEntries([...local.keys()].map(id=>[id,state[id].clock]));
     const outgoing:Packet={theme,remote:true,items:[...local].map(([id,data])=>({id,data:publicEntry(data)})),clocks,created:''};
     const send=!reviews.size&&local.size>0&&(!this.own||packetKey(this.own)!==packetKey(outgoing));
     if(send){
       const text=await pack(store,key,theme,true,clocks);
       await remote.write(text);
       this.own=outgoing;
     }
     return {received:rows.length,sent:send,reviews:[...reviews.values()]};
   }finally{this.active=false;}
 }
 resolve(review:Review,takeRemote:boolean){
   const store=this.store,{id,local,incoming}=review;
   const data=takeRemote?incoming:local;
   const previous=store.items().find(row=>row.id===id)?.data;
   check(previous&&canonical(previous)===canonical(local),'本机记录已变化，请重新同步');
   check(!takeRemote||!local.deleted,'本机已删除此项，请保留删除或在另一端另存');
   const state=marks(store);
   state[id]={view:signature(data),clock:tick(review.clock,store.meta().device)};
   store.importReviewed([{id,data:validate(data),previous}],[stamp(state)]);
 }
}
