import { beforeEach, describe, expect, it, vi } from 'vitest';

const LINKEDIN = { id: 7, url: 'https://www.linkedin.com/feed/', active: true };
const OTHER = { id: 8, url: 'https://example.com/', active: false };
const browser = vi.hoisted(() => ({ tabs: [] as { id: number; url: string; active: boolean }[], messages: [] as number[] }));

vi.mock('../extension/src/core/webext-polyfill.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../extension/src/core/webext-polyfill.js')>();
  return {
    ...real,
    queryTabs: async (q: { active?: boolean }) => browser.tabs.filter((t) => !q.active || t.active),
    getSessionStore: () => real.createMemoryKeyValueStore(),
    getLocalStore: () => real.createMemoryKeyValueStore(),
    sendTabMessage: async (tabId: number) => {
      browser.messages.push(tabId);
      return { ok: true, outcome: 'COMMITTED', data: {} };
    },
  };
});

const { resolveTargetTab } = await import('../extension/src/background/tab-router.js');
const { ExtensionEngine } = await import('../extension/src/background/engine.js');
const { createMemoryKeyValueStore } = await import('../extension/src/core/webext-polyfill.js');

beforeEach(() => {
  browser.tabs = [LINKEDIN, OTHER];
  browser.messages.length = 0;
});

describe('choosing the target tab', () => {
  it('uses the named tab', async () => {
    expect((await resolveTargetTab(8))?.id).toBe(8);
  });

  it('picks a tab itself only when none is named', async () => {
    expect((await resolveTargetTab())?.id).toBe(7);
    expect((await resolveTargetTab(0))?.id).toBe(7);
    expect((await resolveTargetTab(0, 'https://example.com/page'))?.id).toBe(8);
  });

  it('returns nothing when the named tab is gone', async () => {
    expect(await resolveTargetTab(99)).toBeNull();
    expect(await resolveTargetTab(99, 'https://example.com/page')).toBeNull();
    expect(await resolveTargetTab(null as never)).toBeNull();
  });

  it('tells the agent which tab is missing and leaves the other tabs alone', async () => {
    const engine = new ExtensionEngine({
      capabilities: { tier: 'tier1-chromium' } as never,
      sessionStore: createMemoryKeyValueStore(),
      localStore: createMemoryKeyValueStore(),
    });
    const fence = { tabId: 99, pageId: '', epoch: 0, leaseId: '' };
    const res = await engine.handleRpc({ id: 'o1', action: 'browser.observe', params: {}, fence }, 'agent-rpc');
    expect(res).toMatchObject({ ok: false, outcome: 'BLOCKED', error: { code: 'TARGET_TAB_NOT_FOUND', retryable: false } });
    expect(res.error?.message).toContain('99');
    expect(browser.messages).toEqual([]);
  });
});
