import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleMcpJsonRpcMessage } from '../cli/src/mcp/stdio-server.js';

const sent: Array<Record<string, unknown>> = [];

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  await handleMcpJsonRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  return sent.at(-1)?.fence;
}

describe('MCP tools act on the tab the caller names', () => {
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return { json: async () => ({ ok: true }) };
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['browser_observe', 'linkedin_status'])('%s passes tabId to the extension', async (tool) => {
    expect(await call(tool, { tabId: 42 })).toMatchObject({ tabId: 42 });
    expect(await call(tool, { tabId: '42' })).toMatchObject({ tabId: 42 });
    expect(await call(tool, {})).toBeUndefined();
    expect(await call(tool, { tabId: true })).toBeUndefined();
  });

  it('browser_act keeps the full fence', async () => {
    const fence = { tabId: 42, pageId: 'pg_1', epoch: 3, leaseId: 'ls_1' };
    expect(await call('browser_act', { op: 'click_ref', ref: 1, ...fence })).toEqual(fence);
  });

  it('browser_act without a complete fence still sends one, so the extension rejects it as stale', async () => {
    expect(await call('browser_act', { op: 'click_ref', ref: 1, tabId: 42 })).toEqual({ tabId: 42, pageId: '', epoch: 0, leaseId: '' });
    expect(await call('browser_act', { op: 'click_ref', ref: 1 })).toEqual({ tabId: 0, pageId: '', epoch: 0, leaseId: '' });
  });
});
