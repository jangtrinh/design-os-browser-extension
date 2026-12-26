import { connect } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startBrokerServer, type RunningBroker } from '../cli/src/daemon/ws-broker.js';

const TOKEN = 'dos_test_token_0123456789abcdef0123';
let broker: RunningBroker;

beforeAll(async () => {
  broker = await startBrokerServer({ port: 0, token: TOKEN, dbPath: ':memory:' });
});
afterAll(async () => {
  await broker.close();
});

/** fetch and http.request normalise the path, so the request line is written by hand. */
function rawStatus(requestLine: string, headers: string[] = []): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(broker.port, '127.0.0.1', () =>
      socket.write([requestLine, `Host: 127.0.0.1:${broker.port}`, ...headers, '', ''].join('\r\n')),
    );
    let raw = '';
    socket.on('data', (c) => (raw += c));
    socket.on('close', () => resolve(raw.split('\r\n')[0]));
    socket.on('error', reject);
  });
}

async function post(path: string, body: unknown): Promise<{ status: number; json: { ok: boolean; error?: { code: string; message: string } } }> {
  const res = await fetch(`http://127.0.0.1:${broker.port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-browser-agent-token': TOKEN },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

describe('one bad request never stops the broker', () => {
  it('answers a path that is not a URL', async () => {
    expect(await rawStatus('GET // HTTP/1.1', ['Connection: close'])).toMatch(/400/);
    expect(await rawStatus('GET //other.example/health HTTP/1.1', ['Connection: close'])).toMatch(/400/);
    expect(await rawStatus('GET // HTTP/1.1', ['Connection: close', 'Origin: https://site.example'])).toMatch(/403/);
    expect((await fetch(`http://127.0.0.1:${broker.port}/health`)).status).toBe(200);
  });

  it('drops a WebSocket upgrade on such a path', async () => {
    const upgrade = ['Connection: Upgrade', 'Upgrade: websocket', 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='];
    expect(await rawStatus('GET // HTTP/1.1', upgrade)).toBe('');
    expect((await fetch(`http://127.0.0.1:${broker.port}/health`)).status).toBe(200);
  });

  it.each([
    ['/reader/pacing', { site: 'linkdin' }, /UNKNOWN_SITE.*linkedin/],
    ['/reader/read', { site: 'linkdin', view: 'profile.self' }, /UNKNOWN_SITE.*linkedin/],
    ['/reader/list', null, /null/],
    ['/reader/audit', { since: { a: 1 } }, /parameter/],
  ])('reports a bad %s body instead of exiting', async (path, body, message) => {
    const res = await post(path, body);
    expect(res).toMatchObject({ status: 500, json: { ok: false, error: { code: 'REQUEST_FAILED' } } });
    expect(res.json.error?.message).toMatch(message);
    expect((await fetch(`http://127.0.0.1:${broker.port}/health`)).status).toBe(200);
  });
});
