import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';

export function database(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON');
  return db;
}

export function atomic(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const day = /^\d{4}-\d{2}-\d{2}$/;
function validDay(s) {
  return day.test(s) && new Date(s).toISOString().slice(0, 10) === s;
}
function instant(s) {
  return typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:00Z$/.test(s)
    && new Date(s).toISOString() === s.replace('Z', '.000Z');
}
export function validate(t) {
  const fields = ['title','kind','status','importance','startDate','due','start','end','sources','deleted'];
  assert.deepEqual(Object.keys(t).sort(), fields.sort());
  assert.ok(t.title.trim() && typeof t.deleted === 'boolean');
  assert.ok(['task','event'].includes(t.kind));
  assert.ok(['pending','completed','canceled'].includes(t.status));
  assert.ok(['important','not_important'].includes(t.importance));
  assert.ok(validDay(t.startDate));
  if (t.due !== null) {
    const d = t.due;
    if (d.precision === 'unknown') {
      assert.deepEqual(Object.keys(d).sort(), ['precision','raw']);
      assert.ok(typeof d.raw === 'string');
    } else {
      new Intl.DateTimeFormat('en', {timeZone:d.zone});
      assert.ok(typeof d.zone === 'string' && d.zone.length);
      assert.deepEqual(Object.keys(d).sort(), ['precision','value','zone']);
      assert.ok(d.precision === 'date' ? validDay(d.value) : d.precision === 'minute' && instant(d.value));
    }
  }
  if (t.kind === 'event') assert.ok(instant(t.start) && instant(t.end) && t.end > t.start);
  else assert.ok(t.start === null && t.end === null);
  assert.ok(Array.isArray(t.sources));
  for (const s of t.sources) {
    assert.deepEqual(Object.keys(s).sort(), ['excerpt','id','input','job','name','recognizedAt'].sort());
    assert.ok(Object.values(s).every(x => typeof x === 'string' && x.trim()));
  }
  return t;
}
