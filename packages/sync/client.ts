import {check} from '../core/model.ts';
import type {Store} from '../database/store.ts';
import type {Change,Request} from './protocol.ts';

export class Synchronizer {
  store:Store; request:Request;
  private running:Promise<void>|null=null;
  constructor(store:Store,request:Request){this.store=store;this.request=request;}
  sync() {
    if(!this.running) this.running=this.exchange().finally(()=>{this.running=null;});
    return this.running;
  }
  private async pull() {
    for (;;) {
      const page=await this.request('/changes?after='+this.store.meta().cursor) as Change[];
      check(Array.isArray(page),'同步服务响应无效');
      if (!page.length) return;
      this.store.apply(page);
    }
  }
  private async exchange() {
    for (const op of this.store.queue()) {
      const result=await this.request('/ops',JSON.stringify(op)) as {rev:number};
      check(Number.isSafeInteger(result?.rev),'同步回执无效');
      await this.pull();
      this.store.acknowledge(op);
    }
    await this.pull();
    this.store.db.batch([['synced',new Date().toISOString()]]);
  }
}
