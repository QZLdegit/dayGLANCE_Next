import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { atomic } from '../packages/database/node.mjs';
import { validate, uuid } from '../packages/core/model.ts';

// Immutable revisions also form the ordered pull log. M1 retains tombstones, receipts and all revisions.
export async function serve(path, devices, port = 0) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
  db.exec(`CREATE TABLE IF NOT EXISTS changes(seq INTEGER PRIMARY KEY, entity TEXT, event TEXT);
    CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, body TEXT, result TEXT);
    CREATE TABLE IF NOT EXISTS versions(entity TEXT, rev INTEGER, data TEXT, created TEXT, updated TEXT, PRIMARY KEY(entity,rev));
    CREATE TABLE IF NOT EXISTS conflicts(id TEXT PRIMARY KEY, body TEXT);`);
  const latest = id => db.prepare('SELECT rev,data,created,updated FROM versions WHERE entity=? ORDER BY rev DESC LIMIT 1').get(id);
  function emit(id, event) {
    db.prepare('INSERT INTO changes(entity,event) VALUES (?,?)').run(id, JSON.stringify(event));
  }
  function apply(op) {
    const body = JSON.stringify(op);
    const receipt = db.prepare('SELECT * FROM receipts WHERE id=?').get(op.id);
    if (receipt) {
      assert.equal(receipt.body, body, 'operation id reused with different payload');
      return JSON.parse(receipt.result);
    }
    assert.ok([op.id, op.entity, op.device].every(uuid));
    assert.ok(typeof op.clientTime === 'string' && Number.isFinite(Date.parse(op.clientTime)));
    const row = latest(op.entity);
    const rev = row?.rev ?? 0;
    const current = row ? JSON.parse(row.data) : null;
    let base = op.base;
    // A queued successor names the actual predecessor, not a guessed future version.
    let blockedParent = false;
    if (op.parent) {
      const prev = db.prepare('SELECT body,result FROM receipts WHERE id=?').get(op.parent);
      assert.ok(prev && JSON.parse(prev.body).entity === op.entity && JSON.parse(prev.body).device === op.device);
      const previous = JSON.parse(prev.result);
      base = previous.rev;
      blockedParent = Boolean(previous.conflict);
      if (blockedParent) {
        const parent = JSON.parse(prev.body);
        const blocked = JSON.parse(db.prepare('SELECT body FROM conflicts WHERE id=?').get(previous.conflict).body);
        if (blocked.reason === 'stale resolution' && !op.resolve && !op.patch.deleted &&
            Object.keys(op.patch).every(key => !(key in parent.patch))) blockedParent = false;
      }
    }
    assert.ok(Number.isInteger(base) && base >= 0 && base <= rev);
    const original = base ? JSON.parse(db.prepare('SELECT data FROM versions WHERE entity=? AND rev=?').get(op.entity, base).data) : null;
    const proposed = {...op.before,...op.patch};
    validate(proposed);
    let reason;
    let conflict;
    if (op.resolve) {
      const rec = db.prepare('SELECT body FROM conflicts WHERE id=?').get(op.resolve);
      conflict = rec && JSON.parse(rec.body);
      assert.ok(conflict && conflict.entity === op.entity);
      assert.deepEqual(Object.keys(op.patch), ['due']);
      assert.ok(conflict.fields?.length === 1 && conflict.fields[0] === 'due');
      assert.ok(!current.deleted && !conflict.proposed.deleted);
      assert.ok(equal(op.patch.due, op.before.due) || equal(op.patch.due, conflict.proposed.due));
      if (!conflict.open || base !== rev || blockedParent) reason = 'stale resolution';
    } else if (blockedParent) reason = 'predecessor conflict';
    else if (current === null ? base !== 0 : !original) reason = 'identity collision';
    else if (current && (current.deleted || (op.patch.deleted && rev !== base))) reason = 'delete/edit';
    else if (current && Object.keys(op.patch).some(k => !equal(current[k],op.before?.[k]) && !equal(current[k],proposed[k]))) reason = 'same field';
    if (!reason && !op.resolve && base < rev && original) {
      // Include intermediate revisions so a field changed and reverted on
      // another device does not masquerade as an untouched field.
      const history = db.prepare('SELECT data FROM versions WHERE entity=? AND rev>?').all(op.entity,base);
      if (history.some(row => {
        const state=JSON.parse(row.data);
        return Object.keys(op.patch).some(k=>!equal(current[k],op.patch[k]) && !equal(state[k],original[k]));
      })) reason='same field revision';
    }
    const merged = {...current,...op.patch};
    try { validate(merged); } catch { reason = 'invalid merged state'; }
    let result;
    if (reason) {
      assert.ok(!op.resolve || reason === 'stale resolution', 'invalid resolution');
      const record = {id:randomUUID(), entity:op.entity, operation:op.id, device:op.device,
        rev, base, original, before:op.before, current, proposed, fields:Object.keys(op.patch), reason, open:true};
      if (op.resolve) record.resolutionOf = op.resolve;
      db.prepare('INSERT INTO conflicts VALUES (?,?)').run(record.id,JSON.stringify(record));
      emit(op.entity,{conflict:record});
      result = {rev,conflict:record.id};
    } else {
      result = {rev:rev+1};
      const created = row?.created ?? op.clientTime;
      db.prepare('INSERT INTO versions VALUES (?,?,?,?,?)').run(op.entity,result.rev,JSON.stringify(merged),created,op.clientTime);
      emit(op.entity,{rev:result.rev,data:merged,created,updated:op.clientTime});
      if (conflict) {
        Object.assign(conflict,{open:false,resolution:merged,resolvedBy:op.device});
        db.prepare('UPDATE conflicts SET body=? WHERE id=?').run(JSON.stringify(conflict),conflict.id);
        emit(op.entity,{conflict});
      }
    }
    db.prepare('INSERT INTO receipts VALUES (?,?,?)').run(op.id,body,JSON.stringify(result));
    return result;
  }
  const http = createServer(async(req,res)=>{
    try {
      const device=devices.get(req.headers.authorization);
      if (!device) {res.writeHead(401).end();return;}
      let result;
      const url = new URL(req.url,'http://localhost');
      if(req.method === 'POST' && url.pathname === '/ops'){
        req.setEncoding('utf8');
        let body = '';
        for await (const part of req) {body += part; assert.ok(body.length < 128000);}
        const op=JSON.parse(body);
        assert.equal(op.device,device);
        result = atomic(db,()=>apply(op));
      } else if(req.method === 'GET' && url.pathname === '/changes'){
        const cursor=Number(url.searchParams.get('after'));
        assert.ok(Number.isSafeInteger(cursor) && cursor>=0);
        assert.ok(cursor<=db.prepare('SELECT coalesce(max(seq),0) AS tip FROM changes').get().tip);
        result=db.prepare('SELECT * FROM changes WHERE seq>? ORDER BY seq LIMIT 32').all(cursor)
          .map(row=>({...row,event:JSON.parse(row.event)}));
      } else {res.writeHead(404).end();return;}
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(result));
    } catch {res.writeHead(409).end('invalid operation or stale resolution');}
  });
  await new Promise((ok,fail)=>{http.once('error',fail);http.listen(port,'127.0.0.1',ok);});
  return {url:'http://127.0.0.1:'+http.address().port,
    close:async()=>{await new Promise(ok=>http.close(ok));db.close();}};
}
