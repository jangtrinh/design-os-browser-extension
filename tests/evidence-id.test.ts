import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getEvidenceById, recordEvidenceBundle } from '../cli/src/reader/evidence-recorder.js';
import { mintUlid } from '../shared/hash.js';
import { READER_SCHEMA_VERSION, REDACTION_POLICY_ID, type ReaderEnvelope } from '../shared/reader-schema.js';

function envelope(evidenceId: string | null): ReaderEnvelope<Record<string, unknown>> {
  return {
    ok: true,
    schema: READER_SCHEMA_VERSION,
    site: 'youtube-studio',
    view: 'channel.metrics',
    target: 'https://studio.youtube.com/',
    target_key: 'youtube-studio:channel.metrics:self',
    captured_at: '2026-12-26T09:00:00+07:00',
    source: 'live',
    freshness: { max_age_s: 0, age_s: 0, stale: false },
    complete: true,
    missing_required: [],
    gate: 'CLEAR',
    pacing: { site: 'youtube-studio', loads_left_hour: 1, loads_left_day: 1 },
    redaction: { policy: REDACTION_POLICY_ID, fields_redacted: 0 },
    evidence_id: evidenceId,
    audit_id: 'au_1',
    caller: { bot: 'test', routine: 'test' },
    data: { n: 1 },
    notes: [],
    error_code: null,
  };
}

describe('evidence ids', () => {
  let root = '';
  const previous = process.env.BROWSER_AGENT_EVIDENCE_DIR;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dos-evidence-id-'));
    process.env.BROWSER_AGENT_EVIDENCE_DIR = root;
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.BROWSER_AGENT_EVIDENCE_DIR;
    else process.env.BROWSER_AGENT_EVIDENCE_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });

  it('finds a bundle by the id it was given, whatever the site', () => {
    for (const site of ['youtube-studio', 'linkedin', 'x']) {
      const id = mintUlid(`ev_${site}`);
      expect(recordEvidenceBundle({ mode: 'json', envelope: envelope(id) })?.evidence_id).toBe(id);
      expect(getEvidenceById(id)).toMatchObject({ ok: true, evidence_id: id, hashesValid: true });
    }
  });

  it('looks up plain ids only', () => {
    const saved = recordEvidenceBundle({ mode: 'json', envelope: envelope('ev_plain') })!;
    const nested = join(dirname(saved.dir), 'group', 'ev_plain');
    mkdirSync(dirname(nested), { recursive: true });
    cpSync(saved.dir, nested, { recursive: true });

    for (const id of ['group/ev_plain', './ev_plain', '.', '', 'ev plain', 'ev_plain\n']) {
      expect(getEvidenceById(id), JSON.stringify(id)).toMatchObject({ ok: false, error: 'INVALID_EVIDENCE_ID' });
    }
    expect(getEvidenceById('ev_absent')).toMatchObject({ ok: false, error: 'EVIDENCE_NOT_FOUND' });
  });

  it('writes nothing for an id that is not plain', () => {
    expect(() => recordEvidenceBundle({ mode: 'json', envelope: envelope('group/ev_new') })).toThrow('INVALID_EVIDENCE_ID');
    expect(readdirSync(root)).toEqual([]);
  });
});
