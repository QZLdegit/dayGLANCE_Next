import { test } from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {makeTask,validate} from '../packages/core/model.ts';
import {Store,isDeadlineConflict} from '../packages/database/store.ts';
import {openDatabase} from '../packages/database/node.mjs';
import {Synchronizer} from '../packages/sync/client.ts';
import {serve} from '../server/service.mjs';

const due=n=>({precision:'date',value:'2026-12-'+n,zone:'Asia/Shanghai'});
const sample=()=>makeTask('提交实验报告','2026-12-08',due(16),'样例通知：请在 16 日之前提交。');
async function clients(t){
  const dir=mkdtempSync(join(tmpdir(),'dayglance-m1-'));
  const tokens=new Map(),service=await serve(join(dir,'service.sqlite'),tokens);
  function client(name){
    const file=join(dir,name+'.sqlite'),token=randomUUID();
    const c={file,token,online:true};
    c.request=async(path,body)=>{
      if(!c.online)throw Error('模拟断线');
      const res=await fetch(service.url+path,{method:body?'POST':'GET',body,headers:{authorization:c.token}});
      if(!res.ok)throw Error('HTTP '+res.status);
      return res.json();
    };
    c.restart=()=>{
      c.db?.close();c.db=openDatabase(file);c.store=new Store(c.db);c.syncer=new Synchronizer(c.store,c.request);
    };
    c.restart();tokens.set(token,c.store.meta().device);
    c.sync=()=>c.syncer.sync();
    return c;
  }
  const a=client('a'),b=client('b');
  t.after(async()=>{a.db.close();b.db.close();await service.close();rmSync(dir,{force:true,recursive:true});});
  const seed=async(data=sample())=>{const id=a.store.create(data);await a.sync();await b.sync();return id;};
  const clash=async()=>{
    const id=await seed();a.store.edit(id,{due:due(17)});b.store.edit(id,{due:due(18)});
    await a.sync();await b.sync();await a.sync();return {id,c:b.store.conflicts()[0]};
  };
  return {a,b,seed,clash};
}
test('运行时模型保留四种截止精度，拒绝未知字段、假日期、非法时段',()=>{
 for(const d of [due(16),null,{precision:'unknown',raw:'下周左右'},{precision:'minute',value:'2026-12-16T14:00:00Z',zone:'Asia/Shanghai'}]) validate({...sample(),due:d});
 for(const bad of [{startDate:'2026-02-30'},{image:'data:image/png'},{kind:'course'},
  {kind:'event',start:'2026-12-08T10:00:00Z',end:'2026-12-08T09:00:00Z'}]) assert.throws(()=>validate({...sample(),...bad}));
});
test('离线创建、稳定设备与操作 ID、双向修改、来源关联和重开恢复',async t=>{
 const {a,b}=await clients(t);
 const data=sample(),id=a.store.create(data),queue=a.store.queue(),device=a.store.meta().device;
 a.online=false;await assert.rejects(a.sync());a.restart();
 assert.deepEqual(a.store.queue(),queue);assert.equal(a.store.meta().device,device);
 assert.equal(a.store.items()[0].rev,0);assert.deepEqual(a.store.sources(id),data.sources);
 a.online=true;await a.sync();await b.sync();
 b.store.edit(id,{due:due(19)});b.restart();await b.sync();await a.sync();
 assert.deepEqual(a.store.items(),b.store.items());assert.deepEqual(a.store.sources(id),data.sources);
 assert.deepEqual(a.store.items()[0].data.due,due(19));assert.equal(a.store.items()[0].rev,2);
 assert.equal(a.store.items()[0].created,queue[0].clientTime);
 assert.ok(Number.isFinite(Date.parse(a.store.items()[0].updated)));
});
test('断线重放服务端已收到的操作，重复同步共享一次交换',async t=>{
 const {a,b}=await clients(t);a.store.create(sample());const [op]=a.store.queue();
 await a.request('/ops',JSON.stringify(op));a.restart();
 assert.equal(a.sync(),a.sync());await a.sync();await b.sync();
 assert.equal(b.store.meta().cursor,1);assert.equal(a.store.queue().length,0);
 await assert.rejects(a.request('/ops',JSON.stringify({...op,clientTime:new Date().toISOString()})),/409/);
});
test('相同截止冲突保留三值，跨重启只允许一次裁决',async t=>{
 const {a,b,clash}=await clients(t);const {id,c}=await clash();
 assert.deepEqual([c.original.due,c.current.due,c.proposed.due],[due(16),due(17),due(18)]);
 b.store.choose(c.id,'proposed',c.rev);
 assert.throws(()=>b.store.choose(c.id,'current',c.rev));b.restart();
 assert.throws(()=>b.store.choose(c.id,'current',c.rev));assert.equal(b.store.queue().length,1);
 await b.sync();await a.sync();assert.deepEqual(a.store.items()[0].data.due,due(18));
 assert.equal(a.store.conflicts().length,1);assert.equal(a.store.conflicts()[0].open,false);
 assert.deepEqual(a.store.sources(id),b.store.sources(id));
});
test('两端裁决竞争，过期操作幂等，独立后继修改保留',async t=>{
 const {a,b,clash}=await clients(t);const {id,c}=await clash();
 a.store.choose(c.id,'current',c.rev);b.store.choose(c.id,'proposed',c.rev);b.store.edit(id,{status:'completed'});
 await a.sync();const op=b.store.queue()[0];const post=()=>b.request('/ops',JSON.stringify(op));
 assert.deepEqual(await post(),await post());await b.sync();await a.sync();
 assert.equal(a.store.items()[0].data.status,'completed');
 const [late]=a.store.conflicts().filter(x=>x.open);assert.equal(late.reason,'stale resolution');
 assert.equal(late.resolutionOf,c.id);assert.equal(a.store.conflicts().length,2);
 b.store.choose(late.id,'proposed',b.store.items()[0].rev);await b.sync();await a.sync();
 assert.deepEqual(a.store.items(),b.store.items());assert.ok(a.store.conflicts().every(x=>!x.open));
});
test('提交裁决后另一端先改标题，不以迟到裁决覆盖',async t=>{
 const {a,b,clash}=await clients(t);const {id,c}=await clash();
 b.store.choose(c.id,'proposed',c.rev);a.store.edit(id,{title:'修订标题'});await a.sync();await b.sync();
 assert.equal(b.store.items()[0].data.title,'修订标题');assert.deepEqual(b.store.items()[0].data.due,due(17));
 assert.ok(b.store.conflicts().some(x=>x.reason==='stale resolution'&&x.open));
});
test('不同字段合并、保留删除墓碑与离线编辑提议',async t=>{
 const {a,b,seed}=await clients(t);const id=await seed();
 a.store.edit(id,{due:due(17)});b.store.edit(id,{title:'新标题'});await a.sync();await b.sync();await a.sync();
 assert.equal(a.store.items()[0].data.title,'新标题');assert.equal(a.store.conflicts().length,0);
 a.store.edit(id,{deleted:true});b.store.edit(id,{due:due(19)});await a.sync();await b.sync();
 assert.ok(b.store.items()[0].data.deleted);assert.equal(b.store.conflicts()[0].reason,'delete/edit');
 assert.throws(()=>b.store.edit(id,{deleted:false}));
});
test('跨字段合并会产生非法事件时段时生成冲突',async t=>{
 const {a,b,seed}=await clients(t);
 const h=n=>'2026-12-08T'+n+':00:00Z';
 const id=await seed({...sample(),kind:'event',start:h('09'),end:h('12')});
 a.store.edit(id,{start:h('11')});b.store.edit(id,{end:h('10')});await a.sync();await b.sync();
 assert.equal(b.store.conflicts()[0].reason,'invalid merged state');assert.equal(b.store.items()[0].data.end,h('12'));
});
test('冲突记录携带字段集，服务端复核裁决且拒绝非法请求不留半成品',async t=>{
 const {a,b,clash}=await clients(t);const {id,c}=await clash();
 // 截止冲突记录带字段集，可在界面按字段识别并提供裁决按钮
 assert.deepEqual(c.fields,['due']);assert.equal(isDeadlineConflict(c),true);
 b.store.choose(c.id,'proposed',c.rev);
 const item=b.store.items().find(x=>x.id===id);
 const resolution=patch=>({id:randomUUID(),entity:id,device:b.store.meta().device,base:item.rev,
   parent:null,before:item.data,patch,resolve:c.id,clientTime:new Date().toISOString()});
 // 裁决只能提交 due 一个字段，且值必须是当前值或提议值；带越权字段/无关值一律 409
 await assert.rejects(b.request('/ops',JSON.stringify(resolution({due:due(20),title:'越权修改'}))),/409/);
 await assert.rejects(b.request('/ops',JSON.stringify(resolution({due:due(20)}))),/409/);
 await assert.rejects(b.request('/ops',JSON.stringify(resolution({due:due(18),deleted:false}))),/409/);
 // 被拒请求不产生额外冲突或回执：本地仍只有一条待同步裁决，服务端冲突仍开启
 assert.equal(b.store.queue().length,1);
 assert.equal(b.store.conflicts().filter(x=>x.open).length,1);
 // 合法裁决仍可提交，两端收敛且冲突关闭
 await b.sync();await a.sync();
 assert.deepEqual(a.store.items().find(x=>x.id===id).data.due,due(18));
 assert.ok(a.store.conflicts().every(x=>!x.open));
 // 非截止字段同一字段冲突不提供截止裁决入口，裁决请求被拒
 const second=(()=>{const sid=a.store.create(sample());return sid;})();
 await a.sync();await b.sync();
 a.store.edit(second,{title:'标题甲'});b.store.edit(second,{title:'标题乙'});
 await a.sync();await b.sync();
 const title=b.store.conflicts().find(x=>x.entity===second&&x.open);
 assert.deepEqual(title.fields,['title']);assert.equal(isDeadlineConflict(title),false);
 const before=b.store.conflicts().length;
 const target=b.store.items().find(x=>x.id===second);
 await assert.rejects(b.request('/ops',JSON.stringify({id:randomUUID(),entity:second,device:b.store.meta().device,
   base:target.rev,parent:null,before:target.data,patch:{due:due(21)},resolve:title.id,
   clientTime:new Date().toISOString()})),/409/);
 assert.equal(b.store.conflicts().length,before);
});
test('出队前掉电、入队失败、失效授权和未来版本数据库受保护',async t=>{
 const {a,seed}=await clients(t);const id=await seed();const raw=new DatabaseSync(a.file);
 raw.exec("CREATE TRIGGER stop BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'fault'); END;");
 assert.throws(()=>a.store.edit(id,{title:'不应保存'}),/fault/);
 assert.equal(a.store.queue().length,0);assert.equal(a.store.items()[0].data.title,'提交实验报告');raw.exec('DROP TRIGGER stop');
 a.store.edit(id,{due:due(20)});a.token=randomUUID();await assert.rejects(a.sync(),/401/);assert.equal(a.store.queue().length,1);
 raw.exec('PRAGMA user_version=99');raw.close();assert.throws(()=>openDatabase(a.file),/更新版本/);
});
