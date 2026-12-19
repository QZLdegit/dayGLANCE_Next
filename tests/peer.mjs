/* Second-device helper for the installed-client acceptance test. It uses the
 * formal shared Store/Synchronizer modules, not the POC programs.
 * Usage:
 *   node tests/peer.mjs init <db>
 *   node tests/peer.mjs sync <db> <url> <token>
 *   node tests/peer.mjs edit <db> <url> <token> <title> <due-json>
 *   node tests/peer.mjs dump <db>
 * Prints one JSON object; errors go to stderr with exit code 1.
 */
import { Store } from '../packages/database/store.ts';
import { openDatabase } from '../packages/database/node.mjs';
import { Synchronizer } from '../packages/sync/client.ts';

const [command, file, ...rest] = process.argv.slice(2);
if (!command || !file) {
  console.error('usage: node tests/peer.mjs <init|sync|edit|dump> <db> [args]');
  process.exit(2);
}
const db = openDatabase(file);
const store = new Store(db);
const state = () => ({
  device: store.meta().device,
  cursor: store.meta().cursor,
  queue: store.queue().length,
  items: store.items().map(({ id, rev, data }) => ({ id, rev, title: data.title, due: data.due, deleted: data.deleted })),
  conflicts: store.conflicts().map(c => ({ id: c.id, entity: c.entity, reason: c.reason, fields: c.fields, open: c.open })),
  sources: store.items().flatMap(item => store.sources(item.id).map(s => ({ entity: item.id, excerpt: s.excerpt })))
});
function requester(url, token) {
  return async (path, body) => {
    const response = await fetch(url + path, { method: body ? 'POST' : 'GET', body, headers: { authorization: token } });
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response.json();
  };
}
async function synchronize(url, token) {
  await new Synchronizer(store, requester(url, token)).sync();
}
try {
  if (command === 'init' || command === 'dump') {
    // no-op: opening the store is enough
  } else if (command === 'sync') {
    const [url, token] = rest;
    await synchronize(url, token);
  } else if (command === 'edit') {
    const [url, token, title, due] = rest;
    const item = store.items().find(x => x.data.title === title && !x.data.deleted);
    if (!item) throw Error('没有找到标题为 ' + title + ' 的本地事务');
    store.edit(item.id, { due: JSON.parse(due) });
    await synchronize(url, token);
  } else {
    throw Error('未知命令 ' + command);
  }
  console.log(JSON.stringify(state()));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  db.close();
}
