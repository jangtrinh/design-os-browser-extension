import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { dispatchCli } from '../cli/src/commands/dispatch.js';
import { PROTOCOL_VERSION } from '../shared/rpc-envelope.js';

// No broker listens here, so nothing in this file can reach one that is really running.
beforeAll(() => {
  vi.stubEnv('BROWSER_AGENT_PORT', '4999');
  return () => vi.unstubAllEnvs();
});

async function cli(...argv: string[]): Promise<{ code: number; json: Record<string, never> & { ok?: boolean; error?: { code: string; message: string } } }> {
  let out = '';
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  try {
    const code = await dispatchCli(argv);
    return { code, json: JSON.parse(out.slice(0, out.lastIndexOf('\nAGENT_'))) };
  } finally {
    spy.mockRestore();
  }
}

describe('CLI arguments', () => {
  it.each([
    ['an unknown flag', ['linkedin', 'cache', '--sqll', 'SELECT 1'], ['--sqll', 'linkedin cache', '--sql']],
    ['a flag of another command', ['reader', 'list', '--sql', 'SELECT 1'], ['--sql', 'reader list', '--site']],
    ['an unknown flag before the command', ['--sqll', 'linkedin', 'cache'], ['--sqll', 'linkedin cache']],
    ['an unknown flag and no command', ['--sqll'], ['--sqll', '--port']],
    ['a flag named like an object property', ['daemon', 'status', '--__proto__', 'x'], ['--__proto__']],
    ['help with a value', ['daemon', 'status', '--help=false'], ['--help', 'no value']],
    ['a word that belongs to no flag', ['linkedin', 'cache', 'SELECT 1'], ['SELECT 1', 'linkedin cache']],
    ['a port that is not a number', ['daemon', 'status', '--port', 'abc'], ['--port', 'abc', '65535']],
    ['a port out of range', ['daemon', 'status', '--port', '70000'], ['--port', '70000']],
    ['a port with no value', ['daemon', 'status', '--port'], ['--port', 'needs a value']],
    ['a tab that is not a number', ['observe', '--tab', 'abc'], ['--tab', 'abc']],
    ['a count below its minimum', ['observe', '--max-nodes', '0'], ['--max-nodes', '1 or more', '"0"']],
    ['a negative tab', ['observe', '--tab', '-1'], ['--tab', '0 or more', '"-1"']],
    ['an age that is not a number', ['reader', 'read', '--site', 'x', '--view', 'y', '--max-age-s', 'soon'], ['--max-age-s', 'soon']],
    ['a switch with a value', ['daemon', 'token', '--reveal=false'], ['--reveal', 'no value']],
    ['a switch followed by a word', ['daemon', 'token', '--reveal', 'false'], ['false', 'daemon token']],
    ['params that are not JSON', ['reader', 'check', '--check', 'link_status', '--params', '{bad'], ['--params', 'JSON']],
    ['params that are not an object', ['reader', 'read', '--site', 'x', '--view', 'y', '--params', '[1]'], ['--params', 'object']],
    ['params that are null', ['reader', 'check', '--check', 'link_status', '--params', 'null'], ['--params', 'object']],
  ])('names the mistake: %s', async (_case, argv, mentions) => {
    const { code, json } = await cli(...argv);
    expect(code).toBe(1);
    expect(json).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    for (const text of mentions) expect(json.error?.message).toContain(text);
  });

  it.each([
    [['linkedin', 'cache', '--sql', 'SELECT 1 AS n', '--json']],
    [['linkedin', 'cache', '--sql=SELECT 1 AS n']],
    [['--json', 'reader', 'list', '--site', 'linkedin']],
    [['reader', 'cache', '--site', 'x', '--view', 'y', '--target-key', 'k', '--since', '2026-01-01']],
    [['reader', 'pacing', '--port', '4999']],
  ])('runs %j', async (argv) => {
    expect((await cli(...argv)).code).toBe(0);
  });

  it('accepts a negative age and reaches the broker step', async () => {
    const { json } = await cli('reader', 'read', '--site', 'x', '--view', 'y', '--max-age-s', '-1', '--params', '{"a":1}', '--port', '4999');
    expect(json.error?.code).toBe('BROKER_UNREACHABLE');
  });

  it('still reports an unknown command', async () => {
    expect((await cli('reader', 'nope')).json.error?.code).toBe('UNKNOWN_COMMAND');
  });
});

describe('daemon start next to a running broker', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  async function start(protocolVersion: string) {
    server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, service: 'design-os-browser-agent', protocolVersion }));
    });
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    return cli('daemon', 'start', '--port', String((server.address() as AddressInfo).port));
  }

  it('reuses a broker of the same version', async () => {
    const { code, json } = await start(PROTOCOL_VERSION);
    expect(code).toBe(0);
    expect(json).toMatchObject({ ok: true, reusedExistingBroker: true });
  });

  it('says so when the running broker is another version', async () => {
    const { code, json } = await start('0.0.1');
    expect(code).toBe(1);
    expect(json).toMatchObject({ ok: false, error: { code: 'BROKER_VERSION_MISMATCH' } });
    for (const text of ['0.0.1', PROTOCOL_VERSION, 'Stop']) expect(json.error?.message).toContain(text);
  });
});
