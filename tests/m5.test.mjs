import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../packages/database/node.mjs';
import {Store} from '../packages/database/store.ts';
import {makeCourse,occurrence} from '../packages/core/courses.ts';
import {makeTask} from '../packages/core/model.ts';
import {pack,preview} from '../packages/sync/transfer.ts';

const password=crypto.randomUUID();
function local(t){
 const db=openDatabase(':memory:');
 t.after(()=>db.close());
 return new Store(db);
}
test('M5 双端交换保留课程周次和来源，反向确认完成，重复包无新增',async t=>{
 const a=local(t),b=local(t);
 const id=a.create(makeTask('图书馆还书','2026-12-16',null,'借书通知'));
 a.create({...makeCourse('选修','2026-12-14',6,'10:20','11:55'),semesterStart:'2026-12-14',weeks:'1-3',weekType:'odd'});
 const file=await pack(a,password,'dark');
 assert.ok(!file.includes('选修'));
 await assert.rejects(preview(b,file,password+'a'),/口令/);
 const {changes,theme}=await preview(b,file,password);
 assert.equal(theme,'dark');
 assert.equal(b.items().length,0);
 b.importReviewed(changes.filter(x=>x.selected));
 assert.equal(b.sources(id)[0].excerpt,'借书通知');
 const course=b.items().find(x=>x.data.kind==='course').data;
 assert.ok(occurrence(course,'2026-12-19'));
 assert.equal(occurrence(course,'2026-12-26'),null);
 assert.equal((await preview(b,file,password)).changes.length,0);
 b.edit(id,{status:'completed'});
 const result=await preview(a,await pack(b,password,'system'),password);
 assert.equal(result.changes.length,1);
 assert.equal(result.changes[0].selected,false);
 a.importReviewed(result.changes);
 assert.equal(a.items().find(x=>x.id===id).data.status,'completed');
 assert.equal(a.queue().length,3);
 assert.equal(a.meta().cursor,0);
 assert.throws(()=>a.importReviewed(result.changes),/重新预览/);
});
test('M5 服务交换省略私人文字，保留接收端说明，删除需确认',async t=>{
 const a=local(t),b=local(t);
 const id=a.create({...makeTask('提醒','2026-12-16',{precision:'unknown',raw:'原话'},'原始消息'),description:'笔记'});
 const {changes}=await preview(b,await pack(a,password,'light',true),password);
 assert.ok(!/原话|笔记|原始消息/.test(JSON.stringify(changes)));
 b.importReviewed(changes);
 b.edit(id,{title:'新提醒'});
 const received=await preview(a,await pack(b,password,'light',true),password);
 a.importReviewed(received.changes);
 assert.equal(a.items()[0].data.description,'笔记');
 assert.equal(a.sources(id)[0].excerpt,'原始消息');
 assert.equal(a.items()[0].data.due.raw,'原话');
 a.edit(id,{deleted:true});
 const del=await preview(b,await pack(a,password,'light',true),password);
 assert.equal(del.changes[0].selected,false);
 b.importReviewed(del.changes);
 assert.ok(b.items()[0].data.deleted);
});

import {reminders} from '../packages/core/reminders.ts';
test('M5 仅安排有效课程和有明确时刻的待办，完成后取消',()=>{
 const task=makeTask('交作业','2026-12-14',{precision:'minute',value:'2026-12-16T03:00:00Z',zone:'Asia/Shanghai'},'');
 const course=makeCourse('周三课程','2026-12-14',3,'10:20','11:55','2026-12-20');
 const items=[course,task,{...task,status:'completed'},{...task,due:null}].map((data,i)=>({id:String(i),data}));
 assert.equal(reminders(items,+new Date('2026-12-14T09:00:00')).length,2);
 assert.equal(reminders(items,+new Date('2026-12-17T09:00:00')).length,0);
});
