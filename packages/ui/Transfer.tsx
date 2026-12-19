import React,{useEffect,useRef,useState} from 'react';
import {pack,preview,type Difference} from '../sync/transfer.ts';
import {displayDue,type Entry} from '../core/model.ts';
import type {Store} from '../database/store.ts';
import type {Cloud} from './useCloud';
import {mobile,request} from './platform';

function describe(x:Entry){
 const schedule=x.kind==='course'?'周'+x.weekday+' '+x.startTime+'–'+x.endTime+' '+(x.weeks||'每周')+' '+({odd:'单周',even:'双周',all:''}[x.weekType??'all'])+' '+(x.teacher??'')+' 至 '+(x.effectiveUntil||'长期'):
   x.kind==='event'?new Date(x.start).toLocaleString()+' – '+new Date(x.end).toLocaleString():displayDue(x.due);
 return [x.deleted?'删除':x.status==='completed'?'已完成':x.status==='canceled'?'已取消':'',x.title,x.startDate,schedule,x.location,x.description,x.importance==='important'?'重要':'不重要'].filter(Boolean).join(' · ');
}
export function Transfer({store,theme,onTheme,changed,cloud}:{cloud:Cloud;store:Store;theme:string;onTheme:(v:string)=>void;changed:()=>void}){
 const picker=useRef<HTMLInputElement>(null),status=useRef<HTMLParagraphElement>(null);
 const [password,passwordSet]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [rows,setRows]=useState<Difference[]>([]),[mode,setMode]=useState(''),[copyTheme,setCopyTheme]=useState(false);
 const [token,setToken]=useState(''),[saved,setSaved]=useState(false);
 const blocked=busy||cloud.busy||!cloud.ready;
 useEffect(()=>{if(cloud.enabled)passwordSet('');},[cloud.enabled]);
 useEffect(()=>{if(message&&!busy)status.current?.scrollIntoView({block:'center'});},[message,busy]);
 useEffect(()=>{request('davStatus').then(r=>setSaved(r.saved)).catch(()=>setMessage('读取本机连接设置失败'));},[]);
 async function configure(action:'saveDav'|'forgetDav'){
   if(action==='forgetDav'&&!confirm('从本机移除 WebDAV 密码？日程和云端文件将保留。'))return;
   setBusy(true);setMessage('');setMode('');setRows([]);
   try{
     const result=await request(action,action==='saveDav'?{token,passphrase:password}:{});
     if(!result.saved&&cloud.enabled)await cloud.disable();
     if(result.saved&&!saved&&localStorage.getItem('davAuto')!=='off')void cloud.run(password,true);
     setSaved(result.saved);setToken('');
     setMessage(result.saved?'连接成功，WebDAV 密码已在本机加密保存。'+(result.empty?'另一端尚未发送同步包。':''):'已从本机移除密码。');
   }catch(e){setMessage((e as Error).message);}
   finally{setBusy(false);}
 }
 async function exchange(action:'savePack'|'openPack'|'sendPack'|'receivePack',file?:File){
   setBusy(true);setMessage('');setMode('');setRows([]);
   const sending=action==='savePack'||action==='sendPack',online=action==='sendPack'||action==='receivePack';
   try{
    if(password.length<8)throw Error('请输入至少 8 位的同步口令，两端使用相同口令');
    if(action==='openPack'&&!mobile&&!file){picker.current?.click();return;}
    if(online&&!token&&!saved)throw Error('请输入管理员提供的 WebDAV 密码');
    if(online&&token===password)throw Error('请为同步包设置不同于 WebDAV 密码的口令');
    const payload=sending?await pack(store,password,theme,online):undefined;
    const result=file?{text:await file.text()}:await request(action,online?{text:payload,token,passphrase:password}:{text:payload});
    if(result.canceled)return;
    if(sending){setMessage(online?'已发送，请在另一台设备接收':'已导出，请将加密文件传给另一台设备');return;}
    const data=await preview(store,result.text,password);
    setRows(data.changes);setMode(data.theme);setCopyTheme(false);
    setMessage('对方导出时间 '+new Date(data.created).toLocaleString()+' · '+data.changes.length+' 项差异。已有记录默认保留本机版本，勾选才会替换。');
   }catch(e){setMessage((e as Error).message);}
   finally{setBusy(false);}
 }
 function accept(){
   const chosen=rows.filter(r=>r.selected);
   try{
    store.importReviewed(chosen);
    if(copyTheme)onTheme(mode);
    setRows([]);setMode('');setMessage('已合并 '+chosen.length+' 项。未选记录保持不变。');changed();
   }catch(e){setMessage((e as Error).message);}
 }
 return <section className="transfer">
  <h2>双端同步</h2>
  <section className="cloud-sync">
   <h3>自动同步 · {cloud.enabled?'已开启':'未开启'}</h3>
   <p>启动、回到前台、恢复联网和保存修改后同步，前台每分钟检查一次。{mobile?'在页面顶部下拉也能立即同步。':''}</p>
   {!cloud.enabled&&<small>{saved?'无需设码。开启后利用已保存的 WebDAV 登录信息加密同步。旧云包请在下方高级选项填写原口令。':'请先在下方验证并记住 WebDAV 密码。'}描述和来源文字仅留在本机。</small>}
   <div className="actions">
    {cloud.enabled&&<button className="primary" disabled={blocked||!saved} onClick={()=>{setMessage('');void cloud.run(password);}}>立即同步</button>}
    <button className={cloud.enabled?"":"primary"} disabled={blocked||(!cloud.enabled&&!saved)} onClick={()=>{setMessage('');if(cloud.enabled)void cloud.disable();else void cloud.run(password,true);}}>{cloud.enabled?'关闭自动同步':'开启自动同步'}</button>
   </div>
   {cloud.message&&<div className={cloud.failed?'error':''} role="status" aria-busy={cloud.busy}>{cloud.message}</div>}
   {cloud.reviews.map(r=><article key={r.id} className="conflict">
    <h3>两端有不同修改</h3>
    <p>本机 · {describe(r.local)}</p><p>另一端 · {describe(r.incoming)}</p>
    <div className="actions"><button disabled={blocked} onClick={()=>cloud.choose(r,false)}>保留本机</button>
     {!r.local.deleted&&<button disabled={blocked} onClick={()=>cloud.choose(r,true)}>采用另一端</button>}</div>
   </article>)}
  </section>
  <details open={!saved||!!password||undefined}><summary>高级选项 · 旧口令、文件和 WebDAV</summary>
  <label>旧云包或文件口令<input type="password" value={password} autoComplete="off" placeholder={cloud.enabled?'自动同步已记住口令，文件操作需另填':'仅旧包或文件操作需填写'} onChange={e=>passwordSet(e.target.value)}/></label>
  <div className="actions"><button disabled={blocked} onClick={()=>exchange('savePack')}>导出加密包</button><button disabled={blocked} onClick={()=>exchange('openPack')}>导入预览</button></div>
  {!mobile&&<input type="file" ref={picker} hidden accept=".dgsync" onChange={e=>{const f=e.target.files?.[0];if(f)exchange('openPack',f);e.target.value='';}}/>}
  <small>包含课程、日程、待办、来源文字和主题，不含图片或 API Key。重复导入按事务编号去重。</small>
  <h3>云端交换 · WebDAV</h3>
  <small>webdav.example.invalid/glance/ · dayglance</small>
  <p>每端保留一份加密副本。遇到冲突时选择要保留的版本。</p>
  <label>WebDAV 密码<input type="password" disabled={blocked} autoComplete="off" value={token} placeholder={saved?'本机已有密码，留空使用':'管理员提供，验证后可记住'} onChange={e=>setToken(e.target.value)}/></label>
  <div className="actions"><button disabled={blocked||(!token&&!saved)} onClick={()=>configure('saveDav')}>{saved&&!token?'验证连接':'验证并记住密码'}</button>
    {saved&&<button disabled={blocked||cloud.enabled} onClick={()=>configure('forgetDav')}>忘记密码</button>}</div>
  <small>{saved?'WebDAV 密码已在本机加密保存。':'仅在验证并记住后保存 WebDAV 密码。'}首次记住登录信息后将默认自动同步。</small>
  {!cloud.enabled&&<div className="actions"><button disabled={blocked} onClick={()=>exchange('receivePack')}>接收并预览</button><button disabled={blocked} onClick={()=>exchange('sendPack')}>发送到另一端</button></div>}
  </details>
  <p role="status" aria-busy={busy} ref={status}>{busy?'处理中…':message}</p>
  {mode&&<><label className="choice"><input type="checkbox" checked={copyTheme} onChange={e=>setCopyTheme(e.target.checked)}/>采用对方主题 · {mode==='dark'?'深色':mode==='light'?'浅色':'跟随系统'}</label>
  {rows.map((r,i)=><label className="choice" key={r.id}><input type="checkbox" checked={r.selected} onChange={e=>setRows(list=>list.map((v,j)=>i===j?{...v,selected:e.target.checked}:v))}/>
    <span>{r.previous&&<small>本机 · {describe(r.previous)}<br/></small>}{r.previous?'对方':'新增'} · {describe(r.data)}</span></label>)}
  <div className="actions"><button className="primary" onClick={accept}>确认合并所选</button><button onClick={()=>{setMode('');setRows([]);setMessage('');}}>取消导入</button></div></>}
 </section>;
}
