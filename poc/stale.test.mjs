import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from './client.mjs';
import { serve } from './server.mjs';

const due = day => ({ precision: 'date', value: `2026-12-${day}`, zone: 'Asia/Shanghai' });

async function conflictFixture(t) {
  const devices = new Map();
  const service = await serve(':memory:', devices);
  t.after(() => service.close());
  const connect = () => {
    const token = randomUUID();
    const client = new Client(':memory:', service.url, token);
    devices.set(token, client.meta.device);
    t.after(() => client.close());
    return client;
  };
  const a = connect();
  const b = connect();
  const entity = a.create({
    title: '测试报告', kind: 'task', status: 'pending', importance: 'important',
    startDate: '2026-12-07', due: due(16), start: null, end: null, sources: [], deleted: false
  });
  await a.sync();
  await b.pull();
  a.edit(entity, { due: due(17) });
  b.edit(entity, { due: due(18) });
  await a.sync();
  await b.sync();
  await a.pull();
  return { a, b, entity, conflict: a.conflicts()[0].id };
}

test('R01 earlier decision survives a late choice; retry and independent edit both converge', async t => {
  const { a, b, entity, conflict } = await conflictFixture(t);
  a.resolve(conflict, { due: due(17) });
  b.resolve(conflict, { due: due(18) });
  b.edit(entity, { status: 'completed' });
  await a.sync();

  // Lose the receipt before the client removes the stale decision from its queue.
  const [late] = b.queue();
  const post = () => b.request('/ops', { method: 'POST', body: JSON.stringify(late) });
  const first = await post();
  assert.deepEqual(await post(), first);
  await b.sync();
  await a.pull();

  assert.equal(b.queue().length, 0);
  assert.deepEqual(a.read(entity), b.read(entity));
  assert.equal(a.read(entity).status, 'completed');
  assert.deepEqual(a.read(entity).due, due(17));
  assert.equal(a.conflicts().length, 2);
  const pending = a.conflicts().filter(c => c.open);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].resolutionOf, conflict);
  assert.deepEqual(pending[0].proposed.due, due(18));
  assert.deepEqual(pending[0].current.due, due(17));
  b.resolve(pending[0].id, { due: due(18) });
  await b.sync();
  await a.pull();
  assert.deepEqual(a.read(entity), b.read(entity));
  assert.deepEqual(a.read(entity).due, due(18));
  assert.ok(a.conflicts().every(c => !c.open));
});

test('R02 intervening edit leaves the original dispute and new choice available', async t => {
  const { a, b, entity, conflict } = await conflictFixture(t);
  b.resolve(conflict, { due: due(18) });
  a.edit(entity, { title: '修订标题' });
  await a.sync();
  await b.sync();
  await a.pull();
  assert.equal(b.queue().length, 0);
  assert.equal(b.read(entity).title, '修订标题');
  assert.deepEqual(b.read(entity).due, due(17));
  assert.ok(b.conflicts().find(c => c.id === conflict).open);
  const next = b.conflicts().find(c => c.resolutionOf === conflict);
  assert.ok(next.open);
  assert.deepEqual(next.proposed.due, due(18));
});
