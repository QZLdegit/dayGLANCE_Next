import {createHmac} from 'node:crypto';
import { app, BrowserWindow, ipcMain, session, dialog, nativeTheme, safeStorage } from 'electron';
import { aiService } from './ai.mjs';
import { readFile,writeFile,unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openDatabase } from '../../packages/database/node.mjs';

const entry = join(app.getAppPath(),'build/app/index.html');
const trusted = pathToFileURL(entry).href;
let database, windowRef;
function sender(event) {
  if(event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== trusted) throw Error('无效的页面来源');
}
// Window chrome colours stay in sync with the renderer theme (title bar overlay,
// window background) instead of following the OS only.
const chrome = {
  light: { overlay: '#F0F2F5', symbol: '#20252B', background: '#F6F7F9' },
  dark:  { overlay: '#1C1F24', symbol: '#E3E6EB', background: '#17191D' }
};
function applyChrome(dark,system) {
  const colors = dark ? chrome.dark : chrome.light;
  nativeTheme.themeSource = system ? 'system' : dark ? 'dark' : 'light';
  if (!windowRef) return;
  windowRef.setBackgroundColor(colors.background);
  try {
    windowRef.setTitleBarOverlay({ color: colors.overlay, symbolColor: colors.symbol, height: 34 });
  } catch { /* a platform without Window Controls Overlay keeps the native frame */ }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  // A second launch must reveal a hidden window too. Focus alone cannot show it.
  function revealWindow(){
    if(!windowRef || windowRef.isDestroyed())return;
    if(windowRef.isMinimized())windowRef.restore();
    windowRef.show();
    windowRef.focus();
  }
  app.on('second-instance',revealWindow);
  app.whenReady().then(async()=>{
    const ai=aiService(app.getPath('userData'),safeStorage);
    const davFile=join(app.getPath('userData'),'webdav.bin');
    const syncFile=join(app.getPath('userData'),'auto-sync.bin');
    async function clearSync(){
      await unlink(syncFile).catch(e=>{if(e.code!=='ENOENT')throw e;});
    }
    async function savedDav(){
      try{return await readFile(davFile);}
      catch(e){if(e.code==='ENOENT')return null;throw e;}
    }
    ipcMain.handle('ai',async(event,action,payload)=>{
      sender(event);
      const filters=[{name:'dayGLANCE 同步包',extensions:['dgsync']}];
      if(action==='savePack'){
        const result=await dialog.showSaveDialog(windowRef,{filters,defaultPath:'dayGLANCE-'+Date.now()+'.dgsync'});
        if(result.canceled)return {canceled:true};
        await writeFile(result.filePath,payload.text,'utf8');
        return {};
      }
      if(action==='syncSeed'){
        const saved=await savedDav();
        if(!saved)throw Error('请先验证 WebDAV 登录');
        return {key:createHmac('sha256',safeStorage.decryptString(saved)).update('dayGLANCE Next/dav/v1').digest('base64')};
      }
      if(action==='autoKey'){
        try{return {key:safeStorage.decryptString(await readFile(syncFile))};}
        catch(e){if(e.code==='ENOENT')return {key:''};throw Error('无法读取同步口令，请重新开启自动同步');}
      }
      if(action==='setAutoKey'){
        if(!payload.key)await clearSync();
        else{
          if(!safeStorage.isEncryptionAvailable())throw Error('本机加密存储不可用');
          await writeFile(syncFile,safeStorage.encryptString(payload.key));
        }
        return {};
      }
      if(action==='davStatus')return {saved:!!(await savedDav())};
      if(action==='forgetDav'){
        await clearSync();
        await unlink(davFile).catch(e=>{if(e.code!=='ENOENT')throw e;});
        return {saved:false};
      }
      if(['saveDav','sendPack','receivePack','readSlot'].includes(action)){
        const sending=action==='sendPack',checking=action==='saveDav';
        let token=payload.token;
        if(!token){
          const saved=await savedDav();
          if(!saved)throw Error('请先填写 WebDAV 密码');
          token=safeStorage.decryptString(saved);
        }
        if(payload.passphrase===token)throw Error('同步口令和 WebDAV 密码必须不同');
        const file=sending||(action==='readSlot'&&payload.own)?'dayglance-next-win-v1.dgsync':'dayglance-next-android-v1.dgsync';
        const response=await fetch('https://webdav.example.invalid/glance/'+file,{
          method:checking?'HEAD':sending?'PUT':'GET',body:sending?payload.text:undefined,redirect:'error',
          headers:{Authorization:'Basic '+Buffer.from('dayglance:'+token).toString('base64'),'Content-Type':'application/octet-stream'},signal:AbortSignal.timeout(20000)});
        if(response.status===401)throw Error('WebDAV 密码不正确');
        // An authenticated request gets 404 until the peer's first upload.
        if(checking&&(response.ok||response.status===404)){
          if(!safeStorage.isEncryptionAvailable())throw Error('本机加密存储不可用，未保存');
          if(payload.token)await writeFile(davFile,safeStorage.encryptString(token));
          return {saved:true,empty:response.status===404};
        }
        if(response.status===404&&action==='readSlot')return {empty:true};
        if(response.status===404&&!sending)throw Error('手机尚未发送同步包');
        if(!response.ok)throw Error('交换服务返回 '+response.status);
        return {text:await response.text()};
      }
      return ai(action,payload);
    });
    session.defaultSession.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false));
    ipcMain.on('storage',(event,command,name,args)=>{
      try {
        sender(event);
        database ??= openDatabase(join(app.getPath('userData'),'dayglance.sqlite'));
        if(command!=='batch' && command!=='query') throw Error('存储命令无效');
        const value=command==='batch'?database.batch(args):database.query(name,args);
        event.returnValue={ok:true,value};
      } catch(error){event.returnValue={ok:false,error:error.message};}
    });
    ipcMain.handle('exchange',async(event,path,body,token)=>{
      sender(event);
      if(!(path==='/ops' && typeof body==='string' || /^\/changes\?after=\d+$/.test(path) && body==null)) throw Error('同步路径无效');
      const response=await fetch('http://127.0.0.1:47286'+path,{
        method:body?'POST':'GET',body,headers:{authorization:token},redirect:'error',signal:AbortSignal.timeout(7000)});
      if(!response.ok) throw Error('同步服务返回 '+response.status);
      return response.json();
    });
    ipcMain.on('theme',(event,dark,system)=>{
      try {
        sender(event);
      } catch {
        return;
      }
      applyChrome(Boolean(dark),system);
    });
    windowRef=new BrowserWindow({width:1230,height:820,minWidth:520,minHeight:420,autoHideMenuBar:true,show:false,
      backgroundColor:chrome.light.background,titleBarStyle:'hidden',
      titleBarOverlay:{color:chrome.light.overlay,symbolColor:chrome.light.symbol,height:34},
      icon:join(app.getAppPath(),'build/icon.png'),
      title:'dayGLANCE Next',webPreferences:{preload:join(app.getAppPath(),'apps/desktop/preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
    windowRef.once('ready-to-show',revealWindow);
    windowRef.webContents.on('will-navigate',event=>event.preventDefault());
    windowRef.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    await windowRef.loadFile(entry);
  });
  app.on('window-all-closed',()=>app.quit());
  app.on('will-quit',()=>database?.close());
}
