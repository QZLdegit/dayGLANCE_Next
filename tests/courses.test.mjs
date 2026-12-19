import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeTask,validate} from '../packages/core/model.ts';
import {occurrence,scheduleForDate,shiftDay,startOfWeek,weekDates,weekdayOf,makeCourse,courseSummary,semesterWeek,weeksLabel} from '../packages/core/courses.ts';
import {Store} from '../packages/database/store.ts';
import {openDatabase} from '../packages/database/node.mjs';

test('M4 课程字段校验：星期、时间、学期范围与结束晚于开始',()=>{
 const course=makeCourse('高等数学A','2026-09-01',1,'08:00','09:40','2027-01-15');
 assert.deepEqual(validate(course),course);
 assert.throws(()=>validate({...course,weekday:0}));
 assert.throws(()=>validate({...course,weekday:8}));
 assert.throws(()=>validate({...course,startTime:'8:00'}));
 assert.throws(()=>validate({...course,endTime:'08:00'}));
 assert.throws(()=>validate({...course,effectiveUntil:'2026-08-31'}));
 assert.throws(()=>validate({...course,effectiveUntil:'2026-13-01'}));
 assert.throws(()=>validate({...course,due:{precision:'date',value:'2026-09-02',zone:'Asia/Shanghai'}}));
 assert.throws(()=>validate({...course,kind:'task'}));
});

test('M4 每周重复只在匹配星期与有效日期内生成，且不改动原始记录',()=>{
 const course=makeCourse('大学物理','2026-09-01',3,'14:00','15:40','2027-01-15');
 assert.equal(weekdayOf('2026-12-16'),3);
 const hit=occurrence(course,'2026-12-16');
 assert.ok(hit);
 assert.equal(hit.start.getHours(),14);
 assert.equal(hit.end.getHours(),15);
 assert.equal(occurrence(course,'2026-12-17'),null);
 assert.equal(occurrence(course,'2026-08-26'),null);
 assert.equal(occurrence(course,'2027-01-20'),null);
 assert.equal(courseSummary(course),'周三 14:00–15:40');
});

test('M4 周视图按周一开始，跨月与跨年日期正确',()=>{
 assert.equal(startOfWeek('2026-12-16'),'2026-12-14');
 assert.deepEqual(weekDates('2026-12-16'),['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-19','2026-12-20']);
 assert.equal(shiftDay('2026-12-31',1),'2027-01-01');
 assert.equal(startOfWeek('2027-01-01'),'2026-12-28');
});

test('M4 今日安排课程与固定事件按时间排序，待办不进入',()=>{
 const course=makeCourse('高等数学A','2026-09-01',1,'10:00','11:40');
 const items=[
  {id:'c1',data:course},
  {id:'e1',data:{kind:'event',title:'晨会',startDate:'2026-12-14',start:'2026-12-14T01:00:00Z',end:'2026-12-14T01:30:00Z',due:null,importance:'important',status:'pending',deleted:false,sources:[]}},
  {id:'t1',data:makeTask('交作业','2026-12-14',null,'')},
 ];
 const schedule=scheduleForDate(items,'2026-12-14');
 assert.deepEqual(schedule.map(row=>row.data.title),['晨会','高等数学A']);
 assert.deepEqual(schedule.map(row=>row.label),['固定事件','课程']);
 assert.equal(scheduleForDate(items,'2026-12-15').length,0);
});

test('M4 课程创建、编辑、删除后重开数据库仍一致，并保留同步操作队列',t=>{
 const dir=mkdtempSync(join(tmpdir(),'dayglance-courses-')),path=join(dir,'data.sqlite');
 let db=openDatabase(path),store=new Store(db);
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 const id=store.create(makeCourse('线性代数','2026-09-01',2,'10:00','11:40','2027-01-10'));
 store.edit(id,{location:'教二101',teacher:'李老师'});
 const course=store.items().find(item=>item.id===id).data;
 assert.equal(course.title,'线性代数');assert.equal(course.location,'教二101');assert.equal(course.teacher,'李老师');
 assert.equal(store.queue(id).length,2);
 db.close();db=openDatabase(path);store=new Store(db);
 assert.equal(store.items()[0].data.teacher,'李老师');
 assert.equal(store.queue(id).length,2);
 store.edit(id,{deleted:true});
 assert.equal(store.items()[0].data.deleted,true);
 assert.throws(()=>store.edit(id,{deleted:false}));
});

test('M4 单双周与周次范围：学期第1周、奇数/偶数周、指定区间',()=>{
 const base=makeCourse('大学物理','2026-08-31',1,'08:25','10:00');
 const odd={...base,semesterStart:'2026-08-31',weeks:'2-5,10-18',weekType:'odd'};
 assert.equal(semesterWeek('2026-08-31','2026-08-31'),1);
 assert.equal(semesterWeek('2026-08-31','2026-09-07'),2);
 assert.equal(occurrence(odd,'2026-09-07'),null); // 第2周为双周
 assert.ok(occurrence(odd,'2026-09-14')); // 第3周单周且在2-5
 assert.equal(occurrence(odd,'2026-10-05'),null); // 第6周不在区间
 assert.ok(occurrence(odd,'2026-11-09')); // 第11周单周且在10-18
 assert.equal(weeksLabel(odd),'第2-5,10-18周（单周）');
 const even={...base,semesterStart:'2026-08-31',weekType:'even',weeks:''};
 assert.ok(occurrence(even,'2026-09-07')); // 空周次范围=周次类型内所有周
 assert.equal(occurrence(even,'2026-09-14'),null);
 assert.throws(()=>validate({...base,weeks:'0-3'}));
 assert.throws(()=>validate({...base,weeks:'5-2'}));
 assert.throws(()=>validate({...base,weeks:'1-3,3-4'}));
 assert.throws(()=>validate({...base,weekType:'双'}));
 assert.throws(()=>validate({...base,semesterStart:'2026-13-01'}));
});

test('M4 旧课程（无周次字段）保持每周重复语义',()=>{
 const legacy=makeCourse('旧课程','2026-09-01',2,'10:00','11:40');
 assert.equal(legacy.semesterStart,undefined);
 assert.ok(occurrence(legacy,'2026-12-15'));
 assert.ok(occurrence(legacy,'2026-12-22'));
});

test('M5 空周次表示每周，同一时段全周固定行，晚课和单节不挤到首行',async()=>{
 const {courseRow}=await import('../packages/core/courses.ts');
 validate({...makeCourse('示例','2026-12-14',6),weeks:''});
 assert.deepEqual(['08:25','09:15','10:20','11:10','14:30','16:25','18:50','20:30'].map(courseRow),[0,0,1,1,2,3,4,5]);
});
