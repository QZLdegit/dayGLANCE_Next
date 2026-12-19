import type {Port,Arg,Command} from '../database/store.ts';
declare global {
  interface Window {
    desktop?:Port & {ai(action:string,payload?:unknown):Promise<any>;exchange(path:string,body:string|undefined,token:string):Promise<any>; setTheme?(dark:boolean,system:boolean):void};
    androidHost?:{request(id:string,action:string,payload:string):void;storage(action:string,key:string,args:string):string;exchange(id:string,path:string,body:string,token:string):void;systemDark():boolean;theme(dark:boolean):void};
    sharedImages?:()=>void;
    syncReply?:(id:string,result:string)=>void;
    goBack?:()=>boolean;
  }
}
const native=window.androidHost;
export const mobile=!!native;
// Push the resolved appearance to the platform chrome:
// Android keeps the system bars in sync; Electron recolors the title bar.
export function applyPlatformTheme(dark:boolean,system:boolean) {
  native?.theme(dark);
  window.desktop?.setTheme?.(dark,system);
}
function storage(action:string,key:string,args:unknown[]) {
  const result=JSON.parse(native!.storage(action,key,JSON.stringify(args)));
  if(result.error) throw Error(result.error);
  return result.value;
}
export const port:Port=window.desktop??{
  query:(key:string,args:Arg[]=[])=>storage('query',key,args),
  batch:(commands:Command[])=>storage('batch','',commands)
};
const pending=new Map<string,(result:string)=>void>();
window.syncReply=(id,result)=>pending.get(id)?.(result);
let pairing='';
export function pair(code:string) {
  if(!/^[a-f0-9]{48}$/.test(code.trim())) throw Error('请输入本机服务生成的 48 位配对码');
  pairing=code.trim();
}
export function paired(){return !!pairing;}
export async function exchange(path:string,body?:string) {
  if(!paired()) throw Error('请先在同步与设备中填写本次配对码');
  if(window.desktop) return window.desktop.exchange(path,body,pairing);
  const id=crypto.randomUUID();
  return new Promise((resolve,reject)=>{
    pending.set(id,raw=>{
      pending.delete(id);
      try {const value=JSON.parse(raw);if(value.error)throw Error(value.error);resolve(value);}catch(e){reject(e);}
    });
    native!.exchange(id,path,body??'',pairing);
  });
}

export function request(action:string,payload:unknown={}):Promise<any>{
 if(window.desktop)return window.desktop.ai(action,payload);
 const id=crypto.randomUUID();
 return new Promise((resolve,reject)=>{
   pending.set(id,raw=>{
    pending.delete(id);
    try{const result=JSON.parse(raw);if(result.error)throw Error(result.error);resolve(result);}
    catch(e){reject(e);}
   });
   native!.request(id,action,JSON.stringify(payload));
 });
}
