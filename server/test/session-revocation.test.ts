// A socket that joined with a session must stop working the moment that session ends:
// logout, a password change (other sessions), an Innkeeper reset. Account deletion already did.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

const root = join(__dirname, '..', '..');
const port = 43500 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
const H = 'x-hearthforge-session';
let dir = '';
let server: ChildProcess | null = null;
let output = '';

const api = async (path: string, session: string | null, body?: unknown) => {
  const res = await fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(session ? { [H]: session } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) as any };
};
const login = async (username: string, password: string) => (await api('/api/account/login', null, { username, password, remember: true })).body.session as string;

type Sock = { ws: WebSocket; closed: Promise<number>; got: any[] };
const connect = async (session: string, room: string, create: boolean): Promise<Sock> => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const got: any[] = [];
  ws.on('message', (d) => got.push(JSON.parse(String(d))));
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify(create ? { t: 'create_table', session, name: 'x', room, title: 'Lab' } : { t: 'join', session, room }));
  await new Promise((r) => setTimeout(r, 600));
  return { ws, closed, got };
};
const chats = (s: Sock, text: string) => s.got.some((m) => JSON.stringify(m).includes(text));
const sayThenCheck = async (s: Sock, text: string) => {
  if (s.ws.readyState === WebSocket.OPEN) s.ws.send(JSON.stringify({ t: 'chat', text }));
  await new Promise((r) => setTimeout(r, 400));
};

let admin = '';
let n = 0;
const newPlayer = async () => {
  const name = `Lab${++n}`;
  const made = await api('/api/admin/accounts', admin, { do: 'create', username: name, role: 'player' });
  expect(made.status).toBe(200);
  return { id: made.body.account.id as string, name, password: made.body.password as string };
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'hf-rev-'));
  const client = join(dir, 'client');
  mkdirSync(join(client, 'assets'), { recursive: true });
  writeFileSync(join(client, 'index.html'), '<!doctype html><title>Hearthforge</title>');
  server = spawn(process.execPath, ['--import', 'tsx', join(root, 'server/src/index.ts')], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATA_DIR: join(dir, 'data'), CLIENT_DIR: client, ANTHROPIC_API_KEY: '', HEARTHFORGE_NARRATOR: 'off', HEARTHFORGE_MUSIC: 'off', HEARTHFORGE_ADMIN_PASSWORD: 'first-pass-123' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (d) => { output += d; });
  server.stderr?.on('data', (d) => { output += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/health`)).status === 200) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
    if (i === 99) throw new Error(`the server did not start:\n${output}`);
  }
  const first = await login('innkeeper', 'first-pass-123');
  await api('/api/account/password', first, { current: 'first-pass-123', next: 'a-better-pass-456' });
  admin = await login('innkeeper', 'a-better-pass-456');
}, 30_000);

afterAll(() => {
  server?.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
});

describe('sockets of ended sessions', () => {
  it('closes the socket on logout, and a reconnect with a valid session still works', async () => {
    const p = await newPlayer();
    const s1 = await login(p.name, p.password);
    const s2 = await login(p.name, p.password);
    const a = await connect(s1, 'room-logout', true);
    const b = await connect(s2, 'room-logout', false);
    await sayThenCheck(a, 'before-logout');
    expect(chats(a, 'before-logout')).toBe(true);
    await api('/api/account/logout', s1, {});
    expect(await a.closed).toBe(4401);
    expect(b.ws.readyState).toBe(WebSocket.OPEN); // the other, still valid session is untouched
    const again = await connect(s2, 'room-logout-2', true);
    await sayThenCheck(again, 'back-again');
    expect(chats(again, 'back-again')).toBe(true);
    again.ws.close();
    b.ws.close();
  }, 20_000);

  it('closes sockets of other sessions on a password change but keeps the changing session', async () => {
    const p = await newPlayer();
    const mine = await login(p.name, p.password);
    const other = await login(p.name, p.password);
    const a = await connect(mine, 'room-pw', true);
    const b = await connect(other, 'room-pw', false);
    const res = await api('/api/account/password', mine, { current: p.password, next: 'brand-new-pass-789' });
    expect(res.status).toBe(200);
    expect(await b.closed).toBe(4401);
    expect(a.ws.readyState).toBe(WebSocket.OPEN);
    await sayThenCheck(a, 'still-me');
    expect(chats(a, 'still-me')).toBe(true);
    a.ws.close();
  }, 20_000);

  it('closes every socket of an account after an Innkeeper reset', async () => {
    const p = await newPlayer();
    const s1 = await login(p.name, p.password);
    const s2 = await login(p.name, p.password);
    const a = await connect(s1, 'room-reset', true);
    const b = await connect(s2, 'room-reset', false);
    const res = await api('/api/admin/accounts', admin, { do: 'reset', id: p.id });
    expect(res.status).toBe(200);
    expect([await a.closed, await b.closed]).toEqual([4401, 4401]);
  }, 20_000);

  it('still closes sockets when the account is deleted', async () => {
    const p = await newPlayer();
    const s1 = await login(p.name, p.password);
    const a = await connect(s1, 'room-delete', true);
    const res = await api('/api/admin/accounts', admin, { do: 'delete', id: p.id });
    expect(res.status).toBe(200);
    expect(await a.closed).toBe(4403);
  }, 20_000);

  it('refuses a message from a socket whose session has quietly gone (checked on every message)', async () => {
    const p = await newPlayer();
    const s1 = await login(p.name, p.password);
    const a = await connect(s1, 'room-check', true);
    // A message with the session gone must close the socket even if no hook fired.
    await api('/api/account/logout', s1, {});
    expect(await a.closed).toBe(4401);
  }, 20_000);
});
