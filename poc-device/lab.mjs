import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { database } from '../poc/model.mjs';
import { serve } from '../poc/server.mjs';

// Local test credentials live beside the disposable test data, outside source control.
const directory = resolve(process.env.DAYGLANCE_LAB_DIR ??
  fileURLToPath(new URL('./data/', import.meta.url)));
mkdirSync(directory, { recursive: true });
const registry = database(join(directory, 'pairing.sqlite'));
registry.exec('CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL)');
const [action, device] = process.argv.slice(2);
try {
  if (action === 'pair') {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(device ?? '')) {
      throw Error('Pass the device UUID shown in the experimental client.');
    }
    registry.prepare('INSERT OR IGNORE INTO devices(id,token) VALUES (?,?)')
      .run(device, randomBytes(24).toString('hex'));
    // Intended for capture by the local operator. Do not store stdout in a test report.
    console.log(registry.prepare('SELECT token FROM devices WHERE id=?').get(device).token);
  } else if (action === 'serve') {
    const port = Number(process.env.DAYGLANCE_LAB_PORT ?? 47185);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid lab port.');
    const lookup = registry.prepare('SELECT id FROM devices WHERE token=?');
    const service = await serve(join(directory, 'service.sqlite'), {
      get: token => typeof token === 'string' ? lookup.get(token)?.id : undefined
    }, port);
    console.log(service.url);
    await new Promise(done => {
      process.once('SIGINT', done);
      process.once('SIGTERM', done);
    });
    await service.close();
  } else {
    throw Error('Usage: node poc-device/lab.mjs serve | pair DEVICE_UUID');
  }
} finally {
  registry.close();
}
