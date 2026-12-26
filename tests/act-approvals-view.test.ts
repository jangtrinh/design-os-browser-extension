import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActApprovalStore } from '../extension/src/core/act-approvals.js';
import { renderActApprovals } from '../extension/src/popup/act-approvals-view.js';

/** Just enough DOM for the view: the popup itself is checked in a real browser. */
class FakeNode {
  children: FakeNode[] = [];
  attributes: Record<string, string> = {};
  className = '';
  hidden = false;
  tabIndex = -1;
  private ownText = '';

  get textContent(): string {
    return this.ownText + this.children.map((c) => c.textContent).join('');
  }
  set textContent(text: string) {
    this.children = [];
    this.ownText = text;
  }
  append(...nodes: FakeNode[]): void {
    this.children.push(...nodes);
    for (const n of nodes) n.parent = this;
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
  addEventListener(): void {}
  parent?: FakeNode;
  clientHeight = 100;
  get scrollHeight(): number {
    return this.textContent.length > 300 ? 200 : 100;
  }
  after(node: FakeNode): void {
    const siblings = this.parent!.children;
    siblings.splice(siblings.indexOf(this) + 1, 0, node);
  }
  find(className: string): FakeNode[] {
    return [...(this.className.split(' ').includes(className) ? [this] : []), ...this.children.flatMap((c) => c.find(className))];
  }
}

const target = { role: 'textbox', name: 'Message', tag: 'textarea' };
const call = { op: 'fill_ref' as const, ref: 1, tabId: 7, epoch: 1, pageUrl: 'https://www.linkedin.com/messaging/', target, reason: 'typing' };
const LONG = `Hi Lan,\n\n${'A long line about Monday. '.repeat(80)}\nLast line: 5 <b>May</b>`;

describe('approvals in the popup', () => {
  let nodes: Record<string, FakeNode>;

  beforeEach(() => {
    nodes = { 'act-panel': new FakeNode(), 'act-list': new FakeNode(), 'act-count': new FakeNode() };
    vi.stubGlobal('document', { getElementById: (id: string) => nodes[id], createElement: () => new FakeNode() });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows every character that will be typed', () => {
    const store = new ActApprovalStore();
    store.request({ ...call, valueLength: LONG.length }, LONG);
    renderActApprovals(store.listForPopup(), () => {});
    const [text] = nodes['act-list'].find('act-text');
    expect(text.textContent).toBe(LONG);
    expect(text.tabIndex).toBe(0);
    expect(nodes['act-list'].find('queue-target')[0].textContent).toContain(`${LONG.length} chars`);
  });

  it('says there is more to read only when the text does not fit', () => {
    const store = new ActApprovalStore();
    store.request(call, LONG);
    store.request(call, 'Short note');
    renderActApprovals(store.listForPopup(), () => {});
    const [long, short] = nodes['act-list'].children;
    expect(long.children.map((c) => c.textContent)[2]).toBe('Long text: scroll to read all of it.');
    expect(short.find('act-more')).toEqual([]);
  });

  it('has no text box for a click', () => {
    const store = new ActApprovalStore();
    store.request({ ...call, op: 'click_ref' });
    renderActApprovals(store.listForPopup(), () => {});
    expect(nodes['act-list'].find('act-text')).toEqual([]);
    expect(nodes['act-list'].find('queue-actions')).toHaveLength(1);
  });

  it('keeps the text for the popup only, and only while a person is deciding', () => {
    let now = 1_000;
    const store = new ActApprovalStore(() => now);
    const approved = store.request(call, 'private words');
    const expired = store.request(call, 'private words');
    expect(JSON.stringify(store.list())).not.toContain('private words');
    expect(JSON.stringify([approved, expired])).not.toContain('private words');

    store.decide(approved.approvalId, 'approved', 'extension-popup');
    expect(store.listForPopup().map((a) => a.value)).toEqual([undefined, 'private words']);
    now += 121_000;
    expect(store.listForPopup()).toEqual([]);
    expect(JSON.stringify([...Object.values(store)].map((v) => (v instanceof Map ? [...v] : v)))).not.toContain('private words');
  });
});
