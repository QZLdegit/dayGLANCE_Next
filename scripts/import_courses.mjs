#!/usr/bin/env node
/**
 * Import parsed weekly courses into a dayGLANCE Next SQLite database.
 *
 *   node scripts/import_courses.mjs --json build/import/courses.json --db <dayglance.sqlite> [--apply]
 *
 * Without --apply this is a dry run. With --apply the database file is backed up
 * next to the original first (`<name>.backup-<timestamp>`), then missing courses
 * are created through the normal Store (same validation/transaction/outbox as the UI).
 *
 * The importer needs the semester anchor: pass --semester-start/--semester-end
 * (week-1 Monday and last day). Defaults match the 2026-2027 first semester.
 */
import { readFileSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openDatabase } from '../packages/database/node.mjs';
import { Store } from '../packages/database/store.ts';
import { validate } from '../packages/core/model.ts';
import { makeCourse, startOfWeek } from '../packages/core/courses.ts';

function arg(name, fallback) {
  const index = process.argv.indexOf('--' + name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
const apply = process.argv.includes('--apply');
const jsonPath = arg('json');
const dbPath = arg('db');
const semesterStart = arg('semester-start', '2026-08-31');
const semesterEnd = arg('semester-end', '2027-01-24');
if (!jsonPath || !dbPath) {
  console.error('用法: node scripts/import_courses.mjs --json <courses.json> --db <dayglance.sqlite> [--apply]');
  process.exit(2);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(semesterStart) || startOfWeek(semesterStart) !== semesterStart) {
  console.error('semester-start 必须是周一: ' + semesterStart);
  process.exit(2);
}
if (!existsSync(dbPath)) {
  console.error('数据库不存在: ' + dbPath);
  process.exit(2);
}
const input = JSON.parse(readFileSync(jsonPath, 'utf8'));
if (!Array.isArray(input.courses)) throw new Error('courses.json 缺少 courses 列表');

let database = openDatabase(dbPath);
let store = new Store(database);
const existing = store.items().filter(item => item.data.kind === 'course' && !item.data.deleted).map(item => item.data);
const signature = data => [data.title, data.weekday, data.startTime, data.endTime, data.weeks ?? '', data.weekType ?? 'all', data.location ?? '', data.teacher ?? ''].join('|');
const known = new Set(existing.map(signature));
const created = [];
const skipped = [];
for (const row of input.courses) {
  const data = {
    ...makeCourse(row.title, semesterStart, row.day, row.startTime, row.endTime, semesterEnd),
    location: row.location ?? '',
    teacher: row.teacher ?? '',
    semesterStart,
    weeks: row.weeks ?? '',
    weekType: row.weekType ?? 'all',
  };
  validate(data);
  const key = signature(data);
  if (known.has(key)) { skipped.push(data.title); continue; }
  known.add(key);
  created.push(data);
}
console.log('待导入', input.courses.length, '条；已存在跳过', skipped.length, '条；新增', created.length, '条');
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
  console.log('  +', data.title, '周' + data.weekday, data.startTime + '-' + data.endTime, data.weeks || '每周', data.location);
}
const after = store.items().filter(item => item.data.kind === 'course' && !item.data.deleted).length;
console.log('导入完成：课程记录', after, '条；总记录', store.items().length, '条；待同步操作', store.queue().length, '条');
database.close();
