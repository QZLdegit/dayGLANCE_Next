import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCandidates,relativeDay,recognitionPrompt} from '../packages/core/recognition.ts';
import {validate} from '../packages/core/model.ts';
const item={title:'提交作业',kind:'task',importance:'important',startDate:'2026-12-07',timeText:'下周五提交',basis:'参考日2026-12-07',
 due:{precision:'date',value:'2026-12-11',zone:'Asia/Shanghai'},sources:[{input:1,excerpt:'下周五提交作业',name:'猜测群聊',nameEvidence:''}]};
test('M3 下周五不提前一周；周日与明天跨月；具体日期保持原值',()=>{
 assert.equal(relativeDay('下周五','2026-12-07'),'2026-12-18');
 assert.equal(relativeDay('下周一','2026-12-13'),'2026-12-14');
 assert.equal(relativeDay('明天','2026-12-31'),'2027-01-01');
 const [c]=parseCandidates(JSON.stringify({items:[item]}),1,'2026-12-07','Asia/Shanghai');
 assert.equal(c.data.due.value,'2026-12-18');validate(c.data);
 const explicit={...item,timeText:'12月11日截止'};
 assert.equal(parseCandidates(JSON.stringify({items:[explicit]}),1,'2026-12-07','Asia/Shanghai')[0].data.due.value,'2026-12-11');
});
test('M3 不可靠相对日期保持待核实，错误一周的分钟截止不得直接确认',()=>{
 const parse=(x,ref='')=>parseCandidates(JSON.stringify({items:[x]}),1,ref,'Asia/Shanghai')[0];
 assert.equal(parse(item).data.due.precision,'unknown');
 assert.equal(parse({...item,due:{precision:'minute',value:'2026-12-11T14:00:00Z',zone:'Asia/Shanghai'}},'2026-12-07').data.due.precision,'unknown');
 assert.match(recognitionPrompt('','Asia/Shanghai'),/未提供/);
});
test('M3 单图多项、多图一项，来源群名不根据正文猜测，来源编号必须有效',()=>{
 const [a,b]=parseCandidates(JSON.stringify({items:[item,{...item,title:'讨论',sources:[{input:1,excerpt:'第一图',name:'课程通知',nameEvidence:'课程通知'},{input:2,excerpt:'第二图补充'}]}]}),2,'2026-12-07','Asia/Shanghai');
 assert.equal(a.data.sources[0].name,'来源未识别');assert.equal(b.data.sources.length,2);
 assert.equal(b.data.sources[0].name,'课程通知');assert.equal(a.data.sources[0].job,b.data.sources[0].job);
 assert.throws(()=>parseCandidates(JSON.stringify({items:[{...item,sources:[{input:3,excerpt:'错误编号'}]}]}),2,'','Asia/Shanghai'));
});
test('M3 非结构化响应失败，缺少事件时刻保留候选但不能入库',()=>{
 assert.throws(()=>parseCandidates('不是JSON',1,'','Asia/Shanghai'));
 const [c]=parseCandidates(JSON.stringify({items:[{...item,kind:'event',start:null,end:null}]}),1,'','Asia/Shanghai');
 assert.throws(()=>validate(c.data));
});

test('M3 真实模型给出较长群名依据时仍保留群名和发送者，无依据才降级',()=>{
 const source={input:1,excerpt:'作业通知：下周五前提交第三章习题',name:'高数A课程群',nameEvidence:'截图顶部群名显示“高数A课程群”',sender:'王老师',senderEvidence:'发送者显示“王老师”'};
 const [kept]=parseCandidates(JSON.stringify({items:[{...item,sources:[source]}]}),1,'2026-12-07','Asia/Shanghai');
 assert.equal(kept.data.sources[0].name,'高数A课程群 · 王老师');
 const [blank]=parseCandidates(JSON.stringify({items:[{...item,sources:[{input:1,excerpt:'正文',name:'猜测群名',nameEvidence:''}]}]}),1,'','Asia/Shanghai');
 assert.equal(blank.data.sources[0].name,'来源未识别');
});

import {messageDay,classOptions} from '../packages/core/messageTime.ts';
import {makeCourse} from '../packages/core/courses.ts';
const zone='Asia/Shanghai';
const sample={kind:'event',title:'物理测试',timeText:'下周',messageTime:'星期三 16:39',
 start:'2026-12-16T08:39:00Z',end:null,sources:[{input:1,excerpt:'下周测试，请准备'}]};
const parseAt=(data,at,ref='')=>parseCandidates(JSON.stringify({items:[data]}),1,ref,zone,new Date(at))[0];
test('QQ 取最近已经发生的星期三，含同日、周一和跨年',()=>{
 const sent=at=>messageDay(sample.messageTime,zone,new Date(at));
 assert.equal(sent('2026-12-19T11:00Z'),'2026-12-16');
 assert.equal(sent('2026-12-21T01:00Z'),'2026-12-16');
 assert.equal(sent('2026-12-16T08:38Z'),'2026-12-09');
 assert.equal(sent('2026-12-16T08:39Z'),'2026-12-16');
 assert.equal(sent('2027-01-01T20:00Z'),'2026-12-30');
});
test('下周测试只确定周范围，保留为待办，不采用消息时刻，按课表有效周次建议',()=>{
 const c=parseAt(sample,'2026-12-19T11:00Z');
 assert.equal(c.data.kind,'task');assert.equal(c.data.start,null);
 assert.equal(c.data.due.precision,'unknown');validate(c.data);
 assert.equal(c.data.startDate,'2026-12-21');
 assert.match(c.timing.caption,/2026-12-21 至 2026-12-27/);
 const course=makeCourse('物理Ⅰ','2026-12-14',2,'08:25','10:00');
 const opts=classOptions([{id:'a',data:course},{id:'b',data:{...course,semesterStart:'2026-12-14',weeks:'1'}},
   {id:'c',data:{...course,title:'化学'}}],c.data,c.timing);
 assert.deepEqual(opts.map(t=>t.id),['a']);
 assert.equal(opts[0].start.getDate(),22);
 assert.equal(parseAt(sample,'2026-12-21T09:00Z').timing.target,'2026-12-21');
 assert.equal(parseAt(sample,'2026-12-21T09:00Z','2026-12-09').timing.target,'2026-12-14');
});
test('同图不同消息独立解析，以消息日为基准，不把时间分隔线当活动时间',()=>{
 const items=[{...sample,timeText:'下周二 08:25-10:00'},{...sample,messageTime:'星期一 15:54',timeText:'明天下午三点'}];
 const [a,b]=parseCandidates(JSON.stringify({items}),1,'',zone,new Date('2026-12-21T11:00Z'));
 assert.equal(a.data.start,'2026-12-22T00:25:00Z');assert.equal(a.data.end,'2026-12-22T02:00:00Z');
 assert.equal(b.data.start,'2026-12-22T07:00:00Z');assert.equal(b.data.end,null);
 assert.equal(parseAt({...sample,timeText:'下周二'},'2026-12-19T11:00Z').data.start,null);
 const clash=parseAt({...sample,timeText:'下周二（12月23日）下午三点'},'2026-12-19T11:00Z');
 assert.equal(clash.checked,false);assert.equal(clash.data.start,null);
});
