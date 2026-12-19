import { DatabaseSync } from 'node:sqlite';
import schema from './schema.json' with { type: 'json' };

export function atomic(db, operation) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(path) {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version > schema.version) throw Error('数据库来自更新版本的客户端');
    for (let i=version; i<schema.version; i++) atomic(db, () => {
      for (const sql of schema.migrations[i]) db.exec(sql);
      db.exec('PRAGMA user_version='+ (i+1));
    });
    const prepare = group => Object.fromEntries(Object.entries(group).map(([key,sql]) => [key, db.prepare(sql)]));
    const queries=prepare(schema.queries), writes=prepare(schema.writes);
    return {
      query(key, args=[]) { return queries[key].all(...args); },
      batch(commands) { atomic(db, () => { for (const [key,...args] of commands) writes[key].run(...args); }); },
      close() { db.close(); }
    };
  } catch (error) { db.close(); throw error; }
}
