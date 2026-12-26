import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkedInSqliteCache } from '../cli/src/db/sqlite-cache.js';
import { ReaderRuntime } from '../cli/src/reader/reader-runtime.js';
import type { CollectedPageSnapshot, EvidenceMode } from '../shared/reader-schema.js';

const NOTE = expect.stringContaining('SCREENSHOT_MISSING');
const PNG = `data:image/png;base64,${Buffer.from('png-bytes').toString('base64')}`;
const caller = { bot: 'test', routine: 'test' };

const page = (url: string): CollectedPageSnapshot => ({
  url, finalUrl: url, title: 'Page', axNodes: [{ role: 'heading', name: 'Page' }], headings: ['Page'], links: [], meta: {},
  bodySample: 'Page', domMarkers: [], structuralAlertTexts: [], loadingIndicators: [], hiddenInstructions: [], scrollStepsExecuted: 0,
});

describe('evidence without the screenshot that was asked for', () => {
  const previous = process.env.BROWSER_AGENT_EVIDENCE_DIR;
  let dir = '';
  let cache: LinkedInSqliteCache;
  let shot: string | undefined;
  let gate: 'CLEAR' | 'BLOCKED_AUTH' = 'CLEAR';
  let runtime: ReaderRuntime;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dos-evidence-shot-'));
    process.env.BROWSER_AGENT_EVIDENCE_DIR = dir;
    cache = new LinkedInSqliteCache(':memory:');
    shot = undefined;
    gate = 'CLEAR';
    runtime = new ReaderRuntime({
      cache,
      mirrorAuditToFile: false,
      collectPage: async (req) =>
        gate === 'CLEAR'
          ? { ok: true, snapshot: page(req.targetUrl), screenshotBase64: shot }
          : { ok: false, gate, gateReason: 'Signed out', screenshotBase64: shot },
    });
  });
  afterEach(() => {
    cache.close();
    if (previous === undefined) delete process.env.BROWSER_AGENT_EVIDENCE_DIR;
    else process.env.BROWSER_AGENT_EVIDENCE_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });

  const read = (evidence: EvidenceMode, max_age_s = 0) =>
    runtime.read({ site: 'generic', view: 'page.snapshot', target: 'https://example.com/a', evidence, max_age_s, caller });

  it.each([['no image', undefined], ['an empty image', 'data:image/png;base64,']])('says so in the answer and on disk (%s)', async (_case, image) => {
    shot = image;
    const env = await read('json+screenshot');
    expect(env.ok).toBe(true);
    expect(env.notes).toContainEqual(NOTE);
    expect(env.notes.filter((n) => n.includes('SCREENSHOT_MISSING'))).toHaveLength(1);

    const saved = runtime.getEvidence(env.evidence_id!);
    expect(saved).toMatchObject({ ok: true, hashesValid: true, screenshot_missing: true });
    expect(saved.manifest?.envelope.notes).toContainEqual(NOTE);
    expect(JSON.parse(readFileSync(saved.files![0], 'utf8')).notes).toContainEqual(NOTE);
  });

  it('stays quiet when the image is there or was not asked for', async () => {
    shot = PNG;
    const withImage = await read('json+screenshot');
    expect(withImage.notes).not.toContainEqual(NOTE);
    expect(runtime.getEvidence(withImage.evidence_id!)).toMatchObject({ screenshot_missing: false });

    shot = undefined;
    const jsonOnly = await read('json');
    expect(jsonOnly.notes).not.toContainEqual(NOTE);
    expect(runtime.getEvidence(jsonOnly.evidence_id!)).toMatchObject({ screenshot_missing: false });
  });

  it('says so when a cached answer has no image behind it', async () => {
    await read('json');
    const cached = await read('json+screenshot', 3600);
    expect(cached.source).toBe('cache');
    expect(cached.notes).toContainEqual(NOTE);
    expect((await read('json', 3600)).notes).not.toContainEqual(NOTE);
  });

  it('says so when a site is paused without an image', async () => {
    gate = 'BLOCKED_AUTH';
    const paused = await read('json');
    expect(runtime.getEvidence(paused.evidence_id!)).toMatchObject({ screenshot_missing: true, manifest: { mode: 'json+screenshot' } });
    expect((await read('json+screenshot')).notes).toContainEqual(NOTE);
  });
});

describe('browser.captureScreenshot', () => {
  it('gives a reason when the browser returns no image', async () => {
    vi.resetModules();
    vi.doMock('../extension/src/background/tab-router.js', () => ({
      resolveTargetTab: async () => ({ id: 7, url: 'https://www.linkedin.com/feed/' }),
      navigateAndWait: async () => {},
    }));
    const { ExtensionEngine } = await import('../extension/src/background/engine.js');
    const { createMemoryKeyValueStore } = await import('../extension/src/core/webext-polyfill.js');
    const engine = new ExtensionEngine({
      capabilities: { tier: 'tier1-chromium' } as never,
      sessionStore: createMemoryKeyValueStore(),
      localStore: createMemoryKeyValueStore(),
    });
    const res = await engine.handleRpc({ id: 's', action: 'browser.captureScreenshot', params: {} }, 'agent-rpc');
    expect(res).toMatchObject({ ok: false, outcome: 'BLOCKED', error: { code: 'SCREENSHOT_UNAVAILABLE' } });
  });
});
