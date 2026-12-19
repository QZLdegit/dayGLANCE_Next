import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import schema from '../packages/database/schema.json' with {type:'json'};
import {openDatabase} from '../packages/database/node.mjs';
import {Store} from '../packages/database/store.ts';
import {makeTask} from '../packages/core/model.ts';
import {makeCourse} from '../packages/core/courses.ts';
import {CloudSync} from '../packages/sync/cloud.ts';
import {pack} from '../packages/sync/transfer.ts';

const phrase=crypto.randomUUID();
const task=()=>({...makeTask('取书','2026-12-16',null,'来源文字'),description:'私人说明'});
function pair(t){
 const slots=[null,null];
 const devices=[0,1].map(i=>{
   const store=new Store(openDatabase(':memory:'));
   t.after(()=>store.db.close());
   const cloud=new CloudSync(store);
   const remote={read:async own=>slots[own?i:1-i],write:async text=>{slots[i]=text;}};
   const run=()=>cloud.cycle(remote,phrase,'system');
   return {store,cloud,remote,run};
 });
 return [...devices,slots];
}
test('自动同步：课程和待办双向传递，不发送私密字段，不重复写入',async t=>{
 const [a,b,slots]=pair(t);
 const id=a.store.create(task());
 const cid=b.store.create(makeCourse('代数','2026-12-14',6,'10:20','11:55'));
 await a.run();
 assert.ok(!slots[0].includes('取书'));
 assert.equal((await b.run()).received,1);
 assert.equal((await a.run()).received,1);
 assert.equal(a.store.items().find(i=>i.id===cid).data.startTime,'10:20');
 assert.equal(b.store.sources(id).length,0);
 assert.equal(b.store.items().find(i=>i.id===id).data.description,'');
 b.store.edit(id,{status:'completed'});
 await b.run();await a.run();
 const data=a.store.items().find(i=>i.id===id).data;
 assert.equal(data.status,'completed');
 assert.equal(data.description,'私人说明');
 assert.equal(a.store.sources(id)[0].excerpt,'来源文字');
 assert.equal((await b.run()).sent,false);
 assert.equal((await a.run()).sent,false);
 assert.equal(a.store.items().length,2);
 assert.equal(a.store.meta().cursor,0);
 b.store.edit(cid,{deleted:true});
 await b.run();await a.run();
 assert.ok(a.store.items().find(i=>i.id===cid).data.deleted);
 assert.equal((await b.run()).reviews.length,0);
});
test('自动同步：断网后重启重试，错误口令不覆盖已有文件',async t=>{
 const [a,b,slots]=pair(t);
 a.store.create(task());
 await a.run();
 const first=slots[0];
 await assert.rejects(b.cloud.cycle(b.remote,'other-phrase','dark'),/口令/);
 assert.equal(slots[0],first);
 assert.equal(slots[1],null);
 assert.equal(b.store.items().length,0);
 const broken={...b.remote,write:async()=>{throw Error('offline');}};
 await assert.rejects(b.cloud.cycle(broken,phrase,'dark'),/offline/);
 assert.equal(b.store.items().length,1);
 await new CloudSync(b.store).cycle(b.remote,phrase,'dark');
 assert.ok(slots[1]);
 assert.equal(b.store.queue().length,1);
 assert.equal((await a.run()).sent,false);
});
test('自动同步：两端离线修改，保留冲突，拒绝过期选择，裁决后收敛',async t=>{
 const [a,b,slots]=pair(t);
 const id=a.store.create(task());
 await a.run();await b.run();
 const before=slots[1];
 a.store.edit(id,{title:'电脑修改'});
 b.store.edit(id,{title:'手机修改'});
 await a.run();
 const {reviews}=await b.run();
 assert.equal(reviews.length,1);
 assert.equal(slots[1],before);
 assert.equal(reviews[0].incoming.title,'电脑修改');
 b.store.edit(id,{title:'手机再次修改'});
 assert.throws(()=>b.cloud.resolve(reviews[0],true),/已变化/);
 b.cloud.resolve((await b.run()).reviews[0],false);
 await b.run();
 assert.equal((await a.run()).reviews.length,0);
 assert.equal(a.store.items()[0].data.title,'手机再次修改');
 assert.equal((await b.run()).sent,false);
});
test('自动同步：兼容旧手动云包，编辑中禁止套用远端结果',async t=>{
 const [a,b,slots]=pair(t);
 a.store.create(task());
 slots[0]=await pack(a.store,phrase,'light',true);
 await assert.rejects(b.cloud.cycle(b.remote,phrase,'system',()=>false),/编辑/);
 assert.equal(b.store.items().length,0);
 assert.equal((await b.run()).received,1);
 assert.equal((await b.run()).reviews.length,0);
 assert.equal((await a.run()).reviews.length,0);
 await b.run(); // propagate the merged legacy and device clocks once
 assert.equal((await a.run()).sent,false);
 assert.equal((await b.run()).sent,false);
});
test('自动同步：v1 数据库原地升级后保留设备、待办和队列',t=>{
 const dir=mkdtempSync(join(tmpdir(),'dg-migrate-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'data.sqlite'),old=new DatabaseSync(file);
 const id=crypto.randomUUID(),device=crypto.randomUUID();
 for(const sql of schema.migrations[0])old.exec(sql);
 old.exec('PRAGMA user_version=1');
 old.prepare(schema.writes.init).run(device);
 old.prepare(schema.writes.newRecord).run(id,JSON.stringify(task()),'now','now');
 old.prepare(schema.writes.enqueue).run(crypto.randomUUID(),id,null,'{}');
 old.close();
 const db=openDatabase(file);
 try{
   const store=new Store(db);
   assert.equal(store.meta().device,device);
   assert.equal(store.items()[0].id,id);
   assert.equal(store.queue(id).length,1);
   assert.equal(db.query('davState').length,0);
 }finally{db.close();}
});
