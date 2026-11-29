// The web server as a whole: started as its own process on a scratch data folder, then asked the
// kind of things the internet asks it, including junk, which must never take it down.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { clientIp, decodedPath } from '../src/http';
import { dayOf } from '../src/day';

const root = join(__dirname, '..', '..');
const port = 41000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let dir = '';
let server: ChildProcess | null = null;
let output = '';

const alive = async () => (await fetch(`${base}/api/health`)).status === 200;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'hf-http-'));
  const client = join(dir, 'client');
  mkdirSync(join(client, 'assets'), { recursive: true });
  writeFileSync(join(client, 'index.html'), '<!doctype html><title>Hearthforge</title>');
  server = spawn(process.execPath, ['--import', 'tsx', join(root, 'server/src/index.ts')], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATA_DIR: join(dir, 'data'), CLIENT_DIR: client, ANTHROPIC_API_KEY: '', HEARTHFORGE_NARRATOR: 'off', HEARTHFORGE_MUSIC: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (d) => { output += d; });
  server.stderr?.on('data', (d) => { output += d; });
  for (let i = 0; i < 100; i++) {
    try { if (await alive()) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`the server did not start:\n${output}`);
}, 30_000);

afterAll(() => {
  server?.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
});

describe('the web server', () => {
  it('answers a malformed address with 400 and keeps running', async () => {
    const res = await fetch(`${base}/%E0%A4%A`);
    expect(res.status).toBe(400);
    expect(await alive()).toBe(true);
    expect(server?.exitCode).toBeNull();
  });

  it('serves the page with its safety headers, and a missing script as 404', async () => {
    const page = await fetch(`${base}/some/deep/link`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Hearthforge');
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(page.headers.get('content-security-policy')).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(page.headers.get('x-frame-options')).toBe('DENY');
    expect((await fetch(`${base}/assets/gone-123.js`)).status).toBe(404);
  });

  it('keeps the Innkeeper and account routes closed without a session', async () => {
    expect((await fetch(`${base}/api/admin/overview`)).status).toBe(401);
    expect((await fetch(`${base}/api/account/me`)).status).toBe(401);
    expect((await fetch(`${base}/api/campaigns`)).status).toBe(401);
    expect((await fetch(`${base}/api/library`)).status).toBe(403);
  });

  it('shows no tables to someone who is not signed in, and survives junk messages', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const got: { t: string; tables?: unknown[] }[] = [];
    ws.on('message', (d) => got.push(JSON.parse(String(d))));
    await new Promise((r) => ws.on('open', r));
    ws.send(JSON.stringify({ t: 'lobby' }));
    for (const junk of ['not json', '[]', 'null', '{"t":5}', '{"t":"join","room":{},"code":[]}', '{"t":"create_table","session":"x"}', '{"t":"delete_table"}']) ws.send(junk);
    await new Promise((r) => setTimeout(r, 500));
    ws.close();
    expect(got.find((m) => m.t === 'tables')?.tables).toEqual([]);
    expect(await alive()).toBe(true);
  });
});

describe('request helpers', () => {
  it('decodes a path, or says it cannot', () => {
    expect(decodedPath('/a%20b')).toBe('/a b');
    expect(decodedPath('/%E0%A4%A')).toBeNull();
  });

  it('takes the address the proxy saw, not one the visitor wrote', () => {
    expect(clientIp('::ffff:10.0.0.2')).toBe('10.0.0.2');
    expect(clientIp('10.0.0.2', '6.6.6.6, 203.0.113.7')).toBe('203.0.113.7');
    expect(clientIp('10.0.0.2', '')).toBe('10.0.0.2');
  });

  it('counts days in the server time zone', () => {
    expect(dayOf(new Date(2026, 10, 29, 0, 30).getTime())).toBe('2026-11-29');
    expect(dayOf(new Date(2026, 10, 28, 23, 59).getTime())).toBe('2026-11-28');
  });
});
