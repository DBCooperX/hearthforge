// Talking to the Innkeeper's side of the server. It goes with the session of the account this
// browser is signed in to; the server lets it in when that account has the Innkeeper role.
import { SESSION_HEADER, accountSession } from '../account';

export const innkeeperSession = accountSession;
export const INNKEEPER_HEADER = SESSION_HEADER;


export class InnError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}

interface Options { method?: 'GET' | 'POST'; body?: unknown; raw?: BodyInit }

async function request(path: string, o: Options = {}): Promise<Response> {
  const headers: Record<string, string> = { [SESSION_HEADER]: innkeeperSession() };
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`/api/admin${path}`, { method: o.method ?? (o.body !== undefined || o.raw !== undefined ? 'POST' : 'GET'), cache: 'no-store', headers, body: o.raw ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined) });
  } catch {
    throw new InnError('offline', 0);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new InnError(String(body?.error ?? 'failed'), res.status);
  }
  return res;
}

export async function inn<T = unknown>(path: string, o: Options = {}): Promise<T> {
  return (await request(path, o)).json() as Promise<T>;
}

/** Fetch a file from the server and hand it to the browser to save. */
export async function innDownload(path: string) {
  const res = await request(path);
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'hearthforge.json';
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Download a backup as one zip (data and every audio, icon and picture file). The server streams it from a one-time link. */
export async function innArchive(name?: string) {
  const res = await fetch('/api/library/download', { method: 'POST', cache: 'no-store', headers: { [SESSION_HEADER]: innkeeperSession(), 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'backup', ...(name ? { name } : {}) }) });
  if (!res.ok) throw new InnError('failed', res.status);
  const { url } = await res.json();
  const a = document.createElement('a');
  a.href = url; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
}
