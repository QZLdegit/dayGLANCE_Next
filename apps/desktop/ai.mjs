import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
let active;
export function aiService(directory,safeStorage) {
 const file=join(directory,'ai-config.json');
 async function load(){try{return JSON.parse(await readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return {};throw e;}}
 function endpoint(base){const u=new URL(base.replace(/\/$/,'')+'/chat/completions');if(u.protocol!=='https:' && !(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))throw Error('模型地址须使用 HTTPS；本机模型可使用 HTTP');return u;}
 return async(action,payload={})=>{
  if(action==='cancel'){active?.abort();return {};}
  if(action==='config'){const c=await load();return {base:c.base??'',model:c.model??'',hasKey:!!c.key};}
  if(action==='save'){
   endpoint(payload.base);
   if(!payload.model?.trim())throw Error('请输入模型名称');
   const old=await load();
   if(payload.key&&!safeStorage.isEncryptionAvailable())throw Error('Windows 凭据加密不可用，未保存 API Key');
   const key=payload.key?safeStorage.encryptString(payload.key).toString('base64'):old.base===payload.base?old.key:undefined;
   await writeFile(file,JSON.stringify({base:payload.base,model:payload.model,key}));return {saved:true};
  }
  if(action!=='recognize'&&action!=='test')throw Error('未知模型操作');
  const c=await load();
  if(!c.base||!c.model)throw Error('请先保存模型配置');
  if(active)throw Error('已有识别正在进行');
  active=new AbortController();
  const timer=setTimeout(()=>active?.abort(),90000);
  try{
   const key=c.key?safeStorage.decryptString(Buffer.from(c.key,'base64')):'';
   const testImage='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAfElEQVR4nNXOQREAMAjAsK7+PTMRPLhGQR4MZRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncV4Htj5QhwF/4nP9ugAAAABJRU5ErkJggg==';
   const images=action==='test'?[testImage]:payload.images;
   if(!Array.isArray(images)||!images.length||images.length>8)throw Error('请选择 1–8 张截图');
   if(images.some(s=>typeof s!=='string'||!/^data:image\/(png|jpeg|webp);base64,/.test(s)||s.length>14000000))throw Error('图片格式或大小不支持');
   const text=action==='test'?'请简短描述这张测试图片。':payload.prompt;
   const response=await fetch(endpoint(c.base),{method:'POST',redirect:'error',signal:active.signal,
    headers:{'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{})},
    body:JSON.stringify({model:c.model,...(endpoint(c.base).hostname==='api.deepseek.com'&&c.model==='deepseek-flash'?{thinking:{type:'disabled'}}:{}),messages:[{role:'user',content:[{type:'text',text},...images.map(url=>({type:'image_url',image_url:{url}}))]}],temperature:0})});
   if(!response.ok)throw Error('模型请求失败，HTTP '+response.status+'。请检查地址、Key、模型和图片支持。');
   const result=await response.json(),content=result.choices?.[0]?.message?.content;
   if(typeof content!=='string')throw Error('模型未返回兼容的文本结果');
   return action==='test'?{message:'视觉消息请求成功。请核对模型回答，确认服务没有忽略图片：'+content.slice(0,300)}:{content};
  }catch(e){if(e.name==='AbortError')throw Error('识别已取消或超过 90 秒');if(e.message?.includes('HTTP')||e.message?.includes('图片')||e.message?.includes('兼容'))throw e;throw Error('模型调用失败，请检查连接与配置');}
  finally{clearTimeout(timer);active=undefined;}
 };
}
