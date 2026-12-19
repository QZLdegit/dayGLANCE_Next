#!/usr/bin/env node
/**
 * Import dayGLANCE fixed events from a JSON export (see scripts/export_xiaomi_calendar.py).
 *
 *   node scripts/import_events.mjs --json build/import/xiaomi-calendar.json --db <dayglance.sqlite> [--apply]
 *
 * Without --apply it is a dry run. With --apply the database is backed up first,
 * then missing events are created through the normal Store (same validation and
 * transaction/outbox path as the UI). Duplicate title/start/end/location are skipped.
 */
import { readFileSync, copyFileSync, existsSync } from 'node:fs';
import { openDatabase } from '../packages/database/node.mjs';
import { Store } from '../packages/database/store.ts';
import { localDay, validate } from '../packages/core/model.ts';

function arg(name, fallback) {
  const index = process.argv.indexOf('--' + name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
const apply = process.argv.includes('--apply');
const jsonPath = arg('json');
const dbPath = arg('db');
if (!jsonPath || !dbPath) {
  console.error('用法: node scripts/import_events.mjs --json <events.json> --db <dayglance.sqlite> [--apply]');
  process.exit(2);
}
if (!existsSync(dbPath)) {
  console.error('数据库不存在: ' + dbPath);
  process.exit(2);
}
const input = JSON.parse(readFileSync(jsonPath, 'utf8'));
if (!Array.isArray(input.events)) throw new Error('events.json 缺少 events 列表');

let database = openDatabase(dbPath);
let store = new Store(database);
const existing = store.items().filter(item => item.data.kind === 'event' && !item.data.deleted).map(item => item.data);
const signature = data => [data.title, data.start, data.end, data.location ?? ''].join('|');
const known = new Set(existing.map(signature));
const created = [];
const skipped = [];
for (const row of input.events) {
  const data = {
    kind: 'event',
    title: String(row.title).trim(),
    description: row.description ? String(row.description) : '',
    location: row.location ? String(row.location) : '',
    startDate: localDay(new Date(row.start)),
    start: row.start,
    end: row.end,
    due: null,
    importance: 'important',
    status: 'pending',
    deleted: false,
    sources: [],
  };
  validate(data);
  const key = signature(data);
  if (known.has(key)) { skipped.push(data.title); continue; }
  known.add(key);
  created.push(data);
}
console.log('待导入', input.events.length, '条；已存在跳过', skipped.length, '条；新增', created.length, '条');
if (!apply) {
  console.log('dry-run：未写数据库。加 --apply 执行导入。');
  database.close();
  process.exit(0);
}
if (!created.length) { database.close(); process.exit(0); }
const backup = dbPath + '.backup-' + new Date().toISOString().replace(/[:.]/g, '-');
copyFileSync(dbPath, backup);
console.log('已备份数据库:', backup);
console.log('备份时业务记录数:', store.items().length);
for (const data of created) {
  store.create(data);
  console.log('  +', data.start, '→', data.end, data.title, data.location ? '| ' + data.location : '');
}
const after = store.items();
console.log('导入完成：事件', after.filter(item => item.data.kind === 'event' && !item.data.deleted).length,
  '条；总记录', after.length, '条；待同步操作', store.queue().length, '条');
database.close();
