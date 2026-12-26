import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LinkedInSqliteCache } from '../cli/src/db/sqlite-cache.js';
import { ReaderRuntime } from '../cli/src/reader/reader-runtime.js';
import type { ReaderSiteId } from '../shared/reader-schema.js';

describe('allowed_hosts from the caller', () => {
  let cache: LinkedInSqliteCache;
  let loaded: string[];
  let runtime: ReaderRuntime;

  beforeEach(() => {
    cache = new LinkedInSqliteCache(':memory:');
    loaded = [];
    let now = Date.parse('2026-12-26T02:00:00Z');
    runtime = new ReaderRuntime({
      cache,
      clock: { now: () => now, sleep: async (ms) => void (now += ms), jitter: () => 0 },
      mirrorAuditToFile: false,
      collectPage: async (req) => {
        loaded.push(req.targetUrl);
        return {
          ok: true,
          snapshot: {
            url: req.targetUrl, finalUrl: req.targetUrl, title: 'Page', axNodes: [], headings: [], links: [], meta: {}, bodySample: '',
            domMarkers: [], structuralAlertTexts: [], loadingIndicators: [], hiddenInstructions: [], scrollStepsExecuted: 0,
          },
        };
      },
    });
  });
  afterEach(() => cache.close());

  const read = (site: ReaderSiteId, view: string, target: string, allowed_hosts?: unknown) =>
    runtime.read({ site, view, target, evidence: 'off', max_age_s: 0, params: allowed_hosts === undefined ? {} : { allowed_hosts }, caller: { bot: 't', routine: 't' } });

  it('never adds a host the adapter does not have', async () => {
    const env = await read('unikorn', 'product.page', 'https://example.com/p/1', ['example.com']);
    expect(env).toMatchObject({ ok: false, gate: 'BLOCKED_POLICY', error_code: 'BLOCKED_POLICY' });
    expect(loaded).toEqual([]);
  });

  it('narrows the hosts when given, as a list or a single name', async () => {
    for (const hosts of [['other.example'], 'other.example']) {
      expect(await read('generic', 'page.snapshot', 'https://example.com/a', hosts)).toMatchObject({ ok: false, gate: 'BLOCKED_POLICY' });
      expect(await read('unikorn', 'product.page', 'https://unikorn.vn/p/1', hosts)).toMatchObject({ ok: false, gate: 'BLOCKED_POLICY' });
    }
    expect(loaded).toEqual([]);
  });

  it('leaves reads inside the list, and reads without a list, as they were', async () => {
    expect((await read('generic', 'page.snapshot', 'https://docs.example.com/a', ['example.com'])).ok).toBe(true);
    expect((await read('generic', 'page.snapshot', 'https://example.com/b')).ok).toBe(true);
    expect((await read('generic', 'page.snapshot', 'https://example.org/c', [])).ok).toBe(true);
    expect(loaded).toHaveLength(3);
  });

  it('keeps the signed-in link check working', async () => {
    const env = await runtime.check('link_status', { urls: ['https://example.com/d'], signed_in: true }, { bot: 't', routine: 't' });
    expect(loaded).toEqual(['https://example.com/d']);
    expect(env.data).toMatchObject({ items: [{ url: 'https://example.com/d', route: 'extension' }] });
  });
});
