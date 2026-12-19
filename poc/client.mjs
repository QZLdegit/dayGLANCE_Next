import { randomUUID } from 'node:crypto';
import { database, atomic, validate } from './model.mjs';

export class Client {
  constructor(path,url,token) {
    this.url=url;
    this.token=token;
    this.db=database(path);
    this.db.exec(`CREATE TABLE IF NOT EXISTS meta(device TEXT, cursor INTEGER);
      CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, rev INTEGER, data TEXT);
      CREATE TABLE IF NOT EXISTS local_view(id TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS outbox(n INTEGER PRIMARY KEY, entity TEXT, operation TEXT);
      CREATE TABLE IF NOT EXISTS conflicts(id TEXT PRIMARY KEY, body TEXT);`);
    if (!this.meta) this.db.prepare('INSERT INTO meta VALUES (?,0)').run(randomUUID());
  }
  get meta(){return this.db.prepare('SELECT * FROM meta').get();}
  queue(){return this.db.prepare('SELECT operation FROM outbox ORDER BY n').all().map(r=>JSON.parse(r.operation));}
  conflicts(){return this.db.prepare('SELECT body FROM conflicts').all().map(r=>JSON.parse(r.body));}
  read(id){
    const row=this.db.prepare('SELECT data FROM local_view WHERE id=?').get(id);
    return row ? JSON.parse(row.data) : null;
  }
  storeView(id,data){
    this.db.prepare('INSERT OR REPLACE INTO local_view VALUES (?,?)').run(id,JSON.stringify(data));
  }
  rebuildView(id){
    const row=this.db.prepare('SELECT data FROM records WHERE id=?').get(id);
    let data=row ? JSON.parse(row.data) : null;
    for(const op of this.queue()) if(op.entity===id) data={...data,...op.patch};
    this.storeView(id,data);
  }
  // The local business view and the pending operation commit or roll back together.
  edit(id,patch,{resolve=null,clientTime=new Date().toISOString()}={}){
    return atomic(this.db,()=>{
      const before=this.read(id);
      if(before?.deleted && !resolve) throw Error('deleted');
      if(before && patch.deleted===false && !resolve) throw Error('restore requires resolution');
      validate({...before,...patch});
      const row=this.db.prepare('SELECT rev FROM records WHERE id=?').get(id);
      const op={id:randomUUID(),entity:id,device:this.meta.device,base:row?.rev??0,
        parent:this.queue().filter(o=>o.entity===id).at(-1)?.id??null,
        before,patch,resolve,clientTime};
      this.storeView(id,{...before,...patch});
      this.db.prepare('INSERT INTO outbox(entity,operation) VALUES (?,?)').run(id,JSON.stringify(op));
      return op;
    });
  }
  create(data){const id=randomUUID();this.edit(id,data);return id;}
  resolve(cid,patch){
    const conflict=this.conflicts().find(c=>c.id===cid && c.open);
    if(!conflict) throw Error('unknown conflict');
    this.edit(conflict.entity,patch,{resolve:cid});
  }
  async request(path,options){
    const res=await fetch(this.url+path,{...options,headers:{authorization:this.token}});
    if(!res.ok) throw Error('sync HTTP '+res.status);
    return res.json();
  }
  async pull(){
    for(;;){
      const changes=await this.request('/changes?after='+this.meta.cursor);
      if(!changes.length)return;
      atomic(this.db,()=>{
        for(const {seq,entity,event} of changes){
          if(event.conflict)this.db.prepare('INSERT OR REPLACE INTO conflicts VALUES (?,?)').run(event.conflict.id,JSON.stringify(event.conflict));
          else this.db.prepare('INSERT OR REPLACE INTO records VALUES (?,?,?)').run(entity,event.rev,JSON.stringify(event.data));
          this.rebuildView(entity);
          this.db.prepare('UPDATE meta SET cursor=?').run(seq);
        }
      });
    }
  }
  async push(){
    for(const op of this.queue()){
      await this.request('/ops',{method:'POST',body:JSON.stringify(op)});
      await this.pull();
      atomic(this.db,()=>{
        this.db.prepare('DELETE FROM outbox WHERE operation=?').run(JSON.stringify(op));
        this.rebuildView(op.entity);
      });
    }
  }
  async sync(){await this.push();await this.pull();}
  close(){this.db.close();}
}
