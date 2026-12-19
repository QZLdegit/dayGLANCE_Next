import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Client } from '../../poc/client.mjs';

const usage = 'dayglance device | create | show <id> | due <id> <YYYY-MM-DD> | status <id> <pending|completed|canceled> | sync | queue | conflicts | resolve <conflict-id> <current|proposed>';
function deadline(day) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw Error('日期格式为 YYYY-MM-DD');
  return { precision: 'minute', value: day + 'T14:00:00Z', zone: 'Asia/Shanghai' };
}
function sample() {
  return {
    title: '提交大学物理实验报告', kind: 'task', importance: 'important', status: 'pending',
    startDate: '2026-12-07', start: null, end: null, due: deadline('2026-12-16'), deleted: false,
    sources: [{
      id: randomUUID(), job: randomUUID(), input: 'A', name: '大学物理课程群',
      excerpt: '请于12月16日22:00前提交实验报告。', recognizedAt: '2026-12-07T08:00:00Z'
    }]
  };
}
function existing(client, id) {
  const item = client.read(id);
  if (!item) throw Error('未找到事务');
  return item;
}
async function run(client, [command, id, arg]) {
  switch (command) {
    case 'device': return { device: client.meta.device };
    case 'create': return { id: client.create(sample()) };
    case 'show': return existing(client, id);
    case 'due': {
      existing(client, id);
      const op = client.edit(id, { due: deadline(arg) });
      return { id, operation: op.id, due: client.read(id).due };
    }
    case 'status': {
      existing(client, id);
      const op = client.edit(id, { status: arg });
      return { id, operation: op.id, status: client.read(id).status };
    }
    case 'sync':
      if (!client.token) throw Error('同步需要 DAYGLANCE_LAB_TOKEN');
      await client.sync();
      return { cursor: client.meta.cursor, pending: client.queue().length };
    case 'queue': return client.queue().map(op => ({ id: op.id, entity: op.entity, base: op.base }));
    case 'conflicts': return client.conflicts();
    case 'resolve': {
      const conflict = client.conflicts().find(item => item.open && item.id === id);
      if (!conflict || !['current', 'proposed'].includes(arg)) throw Error('请选择未解决冲突及 current 或 proposed');
      if (!conflict.current?.due || !conflict.proposed?.due ||
          !['same field', 'same field revision', 'stale resolution'].includes(conflict.reason)) {
        throw Error('本实验入口仅处理双方修改明确截止日期产生的冲突');
      }
      client.resolve(id, { due: conflict[arg].due });
      return { conflict: id, due: conflict[arg].due };
    }
    default: throw Error(usage);
  }
}

let client;
try {
  const args = process.argv.slice(2);
  if (!args.length || args[0] === '--help') {
    console.log(usage);
  } else {
    const dir = process.env.DAYGLANCE_LAB_DATA || join(process.env.LOCALAPPDATA, 'dayGLANCE-next', 'LabData');
    const url = new URL(process.env.DAYGLANCE_LAB_URL || 'http://127.0.0.1:47185');
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw Error('本机验证服务须在 127.0.0.1 上');
    mkdirSync(dir, { recursive: true });
    client = new Client(join(dir, 'windows.sqlite'), url.origin, process.env.DAYGLANCE_LAB_TOKEN);
    const result = await run(client, args);
    console.log(JSON.stringify(result));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client?.close();
}
