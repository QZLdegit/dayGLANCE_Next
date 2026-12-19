const {contextBridge,ipcRenderer}=require('electron');
function storage(command,key,args) {
  const result=ipcRenderer.sendSync('storage',command,key,args);
  if(!result.ok) throw Error(result.error);
  return result.value;
}
contextBridge.exposeInMainWorld('desktop',{
  ai:(action,payload)=>ipcRenderer.invoke('ai',action,payload),
  query:(key,args=[])=>storage('query',key,args),
  batch:commands=>storage('batch',null,commands),
  exchange:(path,body,token)=>ipcRenderer.invoke('exchange',path,body,token),
  setTheme:(dark,system)=>ipcRenderer.send('theme',!!dark,!!system)
});
