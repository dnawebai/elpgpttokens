import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { initDb, getDb } from '../../db/index.js';
import { mintDashboardToken } from '../helpers/auth.js';

let app: Express;
let token = '';

async function call(method: string, p: string, body?: string | object, raw = false) {
  const server = app.listen(0, '127.0.0.1');
  if (!server.listening) await new Promise<void>(r => server.once('listening', () => r()));
  const { port } = server.address() as { port: number };
  const res = await fetch(`http://127.0.0.1:${port}${p}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}),
    },
    body: body === undefined ? undefined : raw ? (body as string) : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  server.close();
  return { status: res.status, body: json };
}

describe('backup import (ELP host move)', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    process.env.FREEAPI_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bkimp-')), 'db.sqlite');
    initDb(process.env.FREEAPI_DB_PATH);
    app = createApp();
    token = mintDashboardToken('import@example.com');
  });

  it('imports a dump from another server and restores it', async () => {
    getDb().prepare("INSERT INTO settings (key, value) VALUES ('import_probe', 'before')").run();
    const created = await call('POST', '/api/backups', {});
    expect(created.status).toBe(201);
    const file = getDb().prepare('SELECT filepath FROM backups WHERE id = ?').get(created.body.backup.id) as { filepath: string };
    const sql = fs.readFileSync(file.filepath, 'utf8');

    getDb().prepare("UPDATE settings SET value = 'after' WHERE key = 'import_probe'").run();
    const imported = await call('POST', '/api/backups/import', sql, true);
    expect(imported.status).toBe(201);
    expect(imported.body.backup.filename).toMatch(/^import-.*\.sql$/);

    const restored = await call('POST', `/api/backups/${imported.body.backup.id}/restore`, {});
    expect(restored.status).toBe(200);
    expect((getDb().prepare("SELECT value FROM settings WHERE key = 'import_probe'").get() as { value: string }).value).toBe('before');
  });

  it('rejects a file that is not a backup, and requires the dashboard session', async () => {
    expect((await call('POST', '/api/backups/import', 'hello world', true)).status).toBe(400);
    const saved = token; token = 'not-a-session';
    expect((await call('POST', '/api/backups/import', 'x', true)).status).toBe(401);
    token = saved;
  });
});
