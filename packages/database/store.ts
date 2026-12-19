import {check,validate,type Entry} from '../core/model.ts';
import type {Operation,Patch,Conflict,Change,Revision} from '../sync/protocol.ts';

export type Arg = string|number|null;
export type Command = [string,...Arg[]];
export interface Port {
  query(key:string, args?:Arg[]): Record<string,any>[];
  batch(commands:Command[]):void;
}
export interface Item {id:string; rev:number; data:Entry; created:string; updated:string}
export class Store {
  db:Port;
  constructor(db:Port) {
    this.db=db;
    db.batch([['init',crypto.randomUUID()]]);
  }
  meta() {return this.db.query('meta')[0];}
  queue(id?:string):Operation[] {
    return this.db.query(id?'entityQueue':'queue',id?[id]:[]).map(r=>JSON.parse(r.body));
  }
  conflicts():Conflict[] {return this.db.query('conflicts').map(r=>JSON.parse(r.body));}
  items():Item[] {
    return this.db.query('list').map(({id,rev,view,created,updated})=>({id,rev,data:JSON.parse(view),created,updated}));
  }
  sources(id:string) {return this.db.query('sources',[id]).map(r=>JSON.parse(r.body));}
  private links(id:string,data:Entry):Command[] {
    const changes:Command[]=[['unlink',id]];
    data.sources.forEach((s,i)=>{changes.push(['source',s.id,JSON.stringify(s)],['link',id,s.id,i]);});
    return changes;
  }
  create(data:Entry) {
    const id=crypto.randomUUID();
    this.write(id,data,null,0);
    return id;
  }
  edit(id:string, patch:Patch) {
    const row=this.db.query('record',[id])[0];
    check(row,'事务不存在');
    this.write(id,patch,null,row.rev);
  }
  choose(cid:string, side:'current'|'proposed', reviewedRev:number) {
    const c=this.conflicts().find(c=>c.id===cid && c.open);
    check(c,'该冲突已经处理');
    check(['current','proposed'].includes(side),'裁决选项无效');
    check(!this.queue().some(op=>op.resolve===cid),'选择已保存，等待同步');
    const row=this.db.query('record',[c.entity])[0];
    check(row && row.rev===reviewedRev,'记录已更新，请重新核对');
    check(isDeadlineConflict(c),'此冲突需要后续完整编辑器处理');
    const due=side==='current'? JSON.parse(row.view).due : c.proposed.due;
    this.write(c.entity,{due},cid,reviewedRev);
  }
  // The same atomic writes are used for a reviewed batch and manual editing.
  importReviewed(rows:{id:string;data:Entry;previous?:Entry}[],extra:Command[]=[]){
    const commands:Command[]=[];
    for(const {id,data,previous} of rows){
      const row=this.db.query('record',[id])[0];
      check(row?.view===JSON.stringify(previous),'记录已更改，请重新预览');
      const patch=Object.fromEntries(Object.entries(data).filter(([key,value])=>
        JSON.stringify(value)!==JSON.stringify(previous?.[key as keyof Entry])));
      if(Object.keys(patch).length)commands.push(...this.prepare(id,patch,null,row?.rev??0,true));
    }
    if(commands.length||extra.length)this.db.batch([...commands,...extra]);
  }
  private write(id:string,patch:Patch,resolve:string|null,base:number) {
    this.db.batch(this.prepare(id,patch,resolve,base,false));
  }
  private prepare(id:string,patch:Patch,resolve:string|null,base:number,importing:boolean):Command[] {
    const row=this.db.query('record',[id])[0];
    const before:Entry|null=row?JSON.parse(row.view):null;
    check(!before?.deleted && !(before && patch.deleted===false), '已删除的事务受保护');
    const data=validate({...before,...patch} as Entry);
    const now=new Date().toISOString();
    if(!importing && patch.status && patch.status!==before?.status) { patch={...patch,completedAt:patch.status==='completed'?now:null}; data.completedAt=patch.completedAt; }
    const op:Operation={id:crypto.randomUUID(),entity:id,device:this.meta().device,base,
      parent:this.queue(id).at(-1)?.id??null,before,patch,resolve,clientTime:now};
    const view=JSON.stringify(data);
    const write:Command=row?['view',view,now,id]:['newRecord',id,view,now,now];
    return [write,...this.links(id,data),['enqueue',op.id,id,resolve,JSON.stringify(op)]];
  }
  private baseline(id:string, revision:Revision, ops:Operation[]):Command[] {
    validate(revision.data);
    const data=ops.reduce((view,op)=>({...view,...op.patch}) as Entry,revision.data);
    const body=JSON.stringify(revision.data);
    return [['base',id,revision.rev,body,JSON.stringify(data),revision.created,ops.at(-1)?.clientTime??revision.updated,revision.updated],...this.links(id,data)];
  }
  apply(page:Change[]) {
    let cursor=this.meta().cursor;
    const commands:Command[]=[];
    for(const change of page) {
      check(change.seq===cursor+1,'同步游标不连续');
      cursor=change.seq;
      if ('conflict' in change.event) {
        const c=change.event.conflict;
        commands.push(['conflict',c.id,change.entity,JSON.stringify(c)]);
      } else commands.push(...this.baseline(change.entity,change.event,this.queue(change.entity)));
    }
    commands.push(['cursor',cursor]);
    this.db.batch(commands);
  }
  acknowledge(op:Operation) {
    const row=this.db.query('record',[op.entity])[0];
    check(row?.base,'缺少服务端基线');
    const rest=this.queue(op.entity).filter(q=>q.id!==op.id);
    const revision={rev:row.rev,data:JSON.parse(row.base),created:row.created,updated:row.confirmedUpdated};
    this.db.batch([['ack',op.id],...this.baseline(op.entity,revision,rest)]);
  }
}
export function isDeadlineConflict(c:Conflict) {
  return c.fields?.length===1 && c.fields[0]==='due' && ['same field','same field revision','stale resolution'].includes(c.reason) &&
    !!c.current && !!c.proposed && !c.current.deleted && !c.proposed.deleted &&
    JSON.stringify(c.proposed.due)!==JSON.stringify(c.current.due);
}
