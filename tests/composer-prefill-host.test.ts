import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prefillVisibleComposer } from '../extension/src/adapters/linkedin/copilot-composer.js';

class FakeTextArea {
  value = 'text the person already typed';
  hasAttribute = () => false;
  getAttribute = () => null;
  setAttribute = () => {};
  focus = () => {};
  dispatchEvent = () => true;
}

function pageAt(href: string): { doc: Document; field: FakeTextArea } {
  const field = new FakeTextArea();
  return { doc: { location: { href }, querySelector: () => field } as unknown as Document, field };
}

describe('Copilot prefill stays on the allowlisted hosts', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLTextAreaElement', FakeTextArea);
    vi.stubGlobal('HTMLInputElement', class {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['https://www.linkedin.com/messaging/thread/42/', 'http://127.0.0.1:4347/fixture/messaging/thread/42'])(
    'fills the composer on %s',
    (href) => {
      const { doc, field } = pageAt(href);
      expect(prefillVisibleComposer(doc, 'Hi')).toMatchObject({ prefilled: true, sent: false });
      expect(field.value).toBe('Hi');
    },
  );

  it.each(['https://notes.example.com/doc', 'https://linkedin.com.example.net/', 'about:blank'])(
    'leaves the page alone on %s and says why',
    (href) => {
      const { doc, field } = pageAt(href);
      const out = prefillVisibleComposer(doc, 'Hi');
      expect(out).toMatchObject({ prefilled: false, sent: false, length: 0 });
      expect(out.reason).toMatch(/LinkedIn/);
      expect(field.value).toBe('text the person already typed');
    },
  );
});
