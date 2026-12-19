import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {serve} from './server.mjs';
import {Client} from './client.mjs';

const minute=day=>({precision:'minute',value:'2026-12-'+day+'T14:00:00Z',zone:'Asia/Shanghai'});
const sample=()=>({kind:'task',title:'提交大学物理实验报告',importance:'important',status:'pending',
  startDate:'2026-12-07',due:minute(16),start:null,end:null,deleted:false,
  sources:[{id:randomUUID(),job:randomUUID(),input:'A',name:'大学物理课程群',
    excerpt:'请于12月16日22:00前提交实验报告。',recognizedAt:'2026-12-07T08:00:00Z'}]});

function scenario(name,run){
  test(name,async()=>{
    const dir=await mkdtemp(join(tmpdir(),'dg-poc-'));
    const servicePath=join(dir,'local-service.sqlite');
    const path=join(dir,'windows.sqlite');
    const devices=new Map();
    const aToken=randomUUID(), bToken=randomUUID();
    const s=await serve(servicePath,devices);
    const f={s,dir,path,a:new Client(path,s.url,aToken),b:new Client(join(dir,'android.sqlite'),s.url,bToken)};
    devices.set(aToken,f.a.meta.device);devices.set(bToken,f.b.meta.device);
    f.restart=()=>{f.a.close();f.a=new Client(path,f.s.url,aToken);};
    f.seed=async(data=sample())=>{const id=f.a.create(data);await f.a.sync();await f.b.sync();return id;};
    f.cut=async()=>{await f.s.close();f.s=null;};
    f.resume=async()=>{f.s=await serve(servicePath,devices);f.a.url=f.b.url=f.s.url;};
    try{await run(f);}finally{f.a.close();f.b.close();await f.s?.close();await rm(dir,{recursive:true,force:true});}
  });
}
scenario('T01 offline persistence',async f=>{
  const id=f.a.create(sample()), before=f.a.read(id), op=f.a.queue()[0];f.restart();
  assert.deepEqual(f.a.read(id),before);assert.deepEqual(f.a.queue(),[op]);assert.equal(f.a.meta.device,op.device);
});
scenario('T02 bidirectional data',async f=>{
  const id=await f.seed();assert.notEqual(f.a.meta.device,f.b.meta.device);
  assert.deepEqual(f.b.read(id),f.a.read(id));f.b.edit(id,{status:'completed'});await f.b.sync();await f.a.sync();assert.equal(f.a.read(id).status,'completed');
});
scenario('T03 disjoint fields',async f=>{
  const id=await f.seed();f.a.edit(id,{due:minute(17)});f.b.edit(id,{status:'completed'});
  await f.a.sync();await f.b.sync();await f.a.pull();
  assert.deepEqual(f.a.read(id),f.b.read(id));assert.deepEqual(f.a.read(id).due,minute(17));assert.equal(f.b.read(id).status,'completed');assert.equal(f.a.conflicts().length,0);
});
async function clash(f,skew=false){
  const id=await f.seed();f.a.edit(id,{due:minute(17)},{clientTime:skew?'2040-01-01T00:00Z':'2026-12-01T00:00Z'});
  f.b.edit(id,{due:minute(18)},{clientTime:'2000-01-01T00:00Z'});await f.a.sync();await f.b.sync();await f.a.pull();return id;
}
scenario('T04 same field conflict',async f=>{
  const id=await clash(f);f.restart();const [c]=f.a.conflicts();
  assert.ok(c.open);assert.deepEqual(c.original.due,minute(16));assert.deepEqual(c.current.due,minute(17));assert.deepEqual(c.proposed.due,minute(18));assert.deepEqual(f.a.read(id).due,minute(17));
});
scenario('T05 manual resolution',async f=>{
  const id=await clash(f);const [c]=f.b.conflicts();f.b.resolve(c.id,{due:c.proposed.due});await f.b.sync();await f.a.pull();
  assert.deepEqual(f.a.read(id),f.b.read(id));assert.deepEqual(f.a.read(id).due,minute(18));assert.equal(f.a.conflicts()[0].open,false);
});
scenario('T06 lost response retry',async f=>{
  const id=f.a.create(sample());const op=f.a.queue()[0];
  const first=await f.a.request('/ops',{method:'POST',body:JSON.stringify(op)}); // discard ACK before dequeue
  assert.equal(first.rev,1);f.restart();await f.a.sync();await f.b.sync();
  assert.equal(f.b.meta.cursor,1);assert.deepEqual(f.a.read(id),f.b.read(id));assert.equal(f.a.queue().length,0);
  await assert.rejects(f.a.request('/ops',{method:'POST',body:JSON.stringify({...op,clientTime:'different'})}));
});
scenario('T07 interrupted transport restart',async f=>{
  const id=await f.seed();const cursor=f.a.meta.cursor;f.a.edit(id,{title:'修订标题'});await f.cut();await assert.rejects(f.a.sync());
  await f.resume();f.restart();assert.equal(f.a.queue().length,1);assert.equal(f.a.meta.cursor,cursor);
  await f.a.sync();await f.b.sync();assert.equal(f.b.read(id).title,'修订标题');assert.equal(f.a.queue().length,0);
});
scenario('T08 delete and offline edit',async f=>{
  const id=await f.seed();f.a.edit(id,{deleted:true});f.b.edit(id,{title:'离线编辑'});await f.a.sync();await f.b.sync();
  assert.equal(f.b.read(id).deleted,true);assert.equal(f.b.conflicts()[0].proposed.title,'离线编辑');assert.ok(f.b.conflicts()[0].open);
});
scenario('T09 deadline precision and zone',async f=>{
  for(const due of [minute(16),{precision:'date',value:'2026-12-16',zone:'Asia/Shanghai'},null,{precision:'unknown',raw:'待核实'}]){
    const id=await f.seed({...sample(),due});assert.deepEqual(f.b.read(id).due,due);
  }
});
scenario('T10 source provenance',async f=>{
  const data=sample();data.sources.push({...data.sources[0],id:randomUUID(),input:'B',excerpt:'补充文字'});
  const id=await f.seed(data);f.b.edit(id,{status:'completed'});await f.b.sync();await f.a.sync();
  assert.deepEqual(f.a.read(id).sources,data.sources);assert.deepEqual(f.b.read(id).sources,data.sources);
});
scenario('T11 device clock skew',async f=>{
  const id=await clash(f,true);assert.deepEqual(f.a.read(id).due,minute(17));assert.deepEqual(f.b.conflicts()[0].proposed.due,minute(18));
});
scenario('T12 invalid merged interval',async f=>{
  const h=n=>'2026-12-16T'+n+':00:00Z';
  const id=await f.seed({...sample(),kind:'event',start:h('09'),end:h('12')});f.a.edit(id,{start:h('11')});f.b.edit(id,{end:h('10')});
  await f.a.sync();await f.b.sync();assert.equal(f.b.conflicts()[0].reason,'invalid merged state');assert.equal(f.b.read(id).end,h('12'));
});

scenario('A01 failed queue insertion rolls back business write',async f=>{
  const id=await f.seed();
  f.a.db.exec("CREATE TRIGGER stop_queue BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'injected'); END;");
  assert.throws(()=>f.a.edit(id,{due:minute(20)}),/injected/);
  f.restart();assert.deepEqual(f.a.read(id).due,minute(16));assert.equal(f.a.queue().length,0);
});

scenario('A02 invalid token and cursor preserve local queue',async f=>{
  await f.seed();f.a.create(sample());const token=f.a.token;f.a.token=randomUUID();
  await assert.rejects(f.a.sync(),/401/);assert.equal(f.a.queue().length,1);f.a.token=token;
  await assert.rejects(f.a.request('/changes?after=9999'),/409/);
  await f.a.sync();assert.equal(f.a.queue().length,0);
});
scenario('A03 restore a closed local database and replay pending op',async f=>{
  const id=await f.seed();f.a.edit(id,{due:minute(19)});const token=f.a.token;
  f.a.close();const copy=join(f.dir,'restore.sqlite');await copyFile(f.path,copy);
  f.a=new Client(f.path,f.s.url,token);await f.a.sync();const restored=new Client(copy,f.s.url,token);
  try{
    assert.equal(restored.queue().length,1);await restored.sync();await f.b.pull();
    assert.deepEqual(restored.read(id),f.b.read(id));assert.deepEqual(restored.read(id).due,minute(19));
    assert.equal(f.b.meta.cursor,2);
  }finally{restored.close();}
});
