import { beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateActPolicy, isAllowedUrl, sameTarget, type ActTarget } from '../extension/src/core/act-policy.js';

// ---- Engine harness: fake tab + content script; no browser, no network. ----
const harness = vi.hoisted(() => ({
  tabUrl: 'https://www.linkedin.com/feed/',
  target: { role: 'link', name: 'Jang Trinh', tag: 'a', href: 'https://www.linkedin.com/in/jangtrinh/' } as Record<string, unknown>,
  dispatched: [] as string[],
  lastParams: undefined as Record<string, unknown> | undefined,
}));

vi.mock('../extension/src/background/tab-router.js', () => ({
  resolveTargetTab: async () => ({ id: 7, url: harness.tabUrl }),
  navigateAndWait: async () => {},
}));

vi.mock('../extension/src/core/webext-polyfill.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../extension/src/core/webext-polyfill.js')>();
  return {
    ...real,
    getSessionStore: () => real.createMemoryKeyValueStore(),
    getLocalStore: () => real.createMemoryKeyValueStore(),
    sendTabMessage: async (_tabId: number, msg: { op: string; params?: Record<string, unknown> }) => {
      if (msg.op === 'describe_ref') return { ok: true, outcome: 'COMMITTED', data: { elementKey: 'k', ...harness.target } };
      harness.dispatched.push(msg.op);
      harness.lastParams = msg.params;
      return { ok: true, outcome: 'COMMITTED', data: { done: msg.op } };
    },
  };
});

const { ExtensionEngine } = await import('../extension/src/background/engine.js');
const { createMemoryKeyValueStore } = await import('../extension/src/core/webext-polyfill.js');

function newEngine() {
  return new ExtensionEngine({
    capabilities: { tier: 'tier1-chromium' } as never,
    sessionStore: createMemoryKeyValueStore(),
    localStore: createMemoryKeyValueStore(),
  });
}

const act = (params: Record<string, unknown>) => ({ id: 'a1', action: 'browser.act', params: { op: 'click_ref', ref: 3, ...params } });

describe('act policy (pure)', () => {
  const page = 'https://www.linkedin.com/feed/';
  const t = (role: string, name: string, extra: Partial<ActTarget> = {}): ActTarget => ({ role, name, tag: role === 'link' ? 'a' : 'button', ...extra });

  it('allows read-only clicks: navigation links, show more, pagination, tabs', () => {
    for (const target of [
      t('link', 'Jang Trinh', { href: 'https://www.linkedin.com/in/jangtrinh/' }),
      t('button', 'Show more'),
      t('button', 'Load more comments'),
      t('button', 'Next'),
      t('button', 'Page 2'),
      t('tab', 'Posts'),
    ]) {
      expect(evaluateActPolicy({ op: 'click_ref', target, pageUrl: page })).toMatchObject({ allowed: true, cls: 'read' });
    }
  });

  it('blocks writes without a human: send, like, comment, connect, message, post, typing, form submit, unknown buttons', () => {
    for (const [op, target] of [
      ['click_ref', t('button', 'Send')],
      ['click_ref', t('link', 'Send', { href: 'https://www.linkedin.com/feed/update/urn:li:share:1/' })],
      ['click_ref', t('button', 'Reaction button state: Like')],
      ['click_ref', t('button', 'Comment')],
      ['click_ref', t('button', 'Connect')],
      ['click_ref', t('link', 'Message', { href: 'https://www.linkedin.com/messaging/compose/?x=1' })],
      ['click_ref', t('button', 'Start a post')],
      ['click_ref', t('button', 'Go', { inForm: true })],
      ['click_ref', t('button', 'Mystery control')],
      ['fill_ref', t('textbox', 'Text editor for creating comment')],
    ] as const) {
      const d = evaluateActPolicy({ op, target, pageUrl: page });
      expect(d.allowed, `${op} ${target.name}`).toBe(false);
      expect(d).toMatchObject({ code: 'ACT_REQUIRES_HUMAN_APPROVAL', needsHuman: true });
    }
  });

  const link = (name: string) => evaluateActPolicy({ op: 'click_ref', target: t('link', name, { href: 'https://www.linkedin.com/feed/update/urn:li:share:1/' }), pageUrl: page });

  it('blocks Vietnamese write labels on links, in composed and decomposed Unicode', () => {
    for (const name of [
      'Gửi', 'Gửi tin nhắn', 'Đăng', 'Đăng bài', 'Đăng lại', 'Thích', 'Bỏ thích', 'Bình luận', 'Trả lời', 'Chia sẻ',
      'Kết nối', 'Mời Lan kết nối', 'Theo dõi', 'Bỏ theo dõi', 'Nhắn tin', 'Chấp nhận', 'Từ chối', 'Ứng tuyển ngay',
      'Lưu', 'Xóa', 'Xoá bài viết', 'Chỉnh sửa', 'Đăng xuất', 'Thanh toán', 'Tham gia nhóm',
      'Thích bài viết', 'Thích (5)', 'Lưu bài viết', 'Lưu việc làm', 'Lưu thay đổi', 'Đăng ngay', 'Đăng kí', 'ĐĂNG',
      'Hủy lời mời', 'Huỷ lời mời', 'Thu hồi lời mời', 'Rút lời mời', 'Bỏ qua', 'Thêm kỹ năng', 'Quảng bá', 'Tắt thông báo',
      'Đang theo dõi', '+ Theo dõi', 'Bước 2 xác nhận', '199k thanh toán', 'Đồng ý', 'Đồng ý và gửi',
      'THÍCH BÀI VIẾT', 'LƯU VIỆC LÀM', 'ĐĂNG LẠI', 'Thích Bài Viết', 'Lưu Việc Làm', 'Đăng Tin', 'Bước 2 đăng kí', '1. Chỉnh sửa',
      'Ngừng theo dõi', 'Nhấn để bỏ theo dõi', 'Nhấn để tải xuống', 'Bấm để báo cáo', 'Tiếp tục chỉnh sửa', 'Viết bình luận',
    ]) {
      expect(link(name), name).toMatchObject({ allowed: false, code: 'ACT_REQUIRES_HUMAN_APPROVAL' });
      expect(link(name.normalize('NFD')), `${name} (NFD)`).toMatchObject({ allowed: false });
    }
  });

  it('still follows Vietnamese names, counts and read links without asking', () => {
    for (const name of [
      'Nguyễn Hải Đăng', 'Thích Nhất Hạnh', 'Lưu Quang Vũ', '12 bình luận', '1.234 người theo dõi', '500+ kết nối',
      '3 lượt chia sẻ', '25 lượt thích', 'Xem bình luận', 'Xem tất cả bình luận', 'Đã lưu', 'Lời mời', 'Xem thêm', 'Bài viết',
      'Xem thêm bình luận', 'Tải thêm bình luận', 'Xem thêm câu trả lời', 'Thêm', 'Trí tuệ nhân tạo', 'Đào tạo', 'Nhà sáng tạo',
      'Thu mua', 'Chế độ ẩn danh', '10K+ kết nối', '1,5 nghìn bình luận', 'Kết nối của tôi', 'Tin nhắn đã gửi', 'Người gửi',
      '12 thích', '500+ thích', '3 lưu', 'Xem báo cáo', 'Đã chỉnh sửa', '25 lượt thích bài viết',
    ]) {
      expect(link(name), name).toMatchObject({ allowed: true, cls: 'read' });
    }
  });

  it('treats a link that opens no page like a button', () => {
    const at = (href: string, name = 'Mystery control', pageUrl = page) =>
      evaluateActPolicy({ op: 'click_ref', target: t('link', name, { href }), pageUrl });

    for (const [href, pageUrl] of [
      ['https://www.linkedin.com/feed/#'],
      ['https://www.linkedin.com/feed/#!'],
      ['https://www.linkedin.com/feed/#0'],
      ['https://www.linkedin.com/feed/'],
      ['https://www.linkedin.com/feed/', 'https://www.linkedin.com/feed/#comments'],
      ['https://www.linkedin.com/', 'https://www.linkedin.com'],
      ['https://www.linkedin.com/base/#'],
      ['#'],
      ['javascript:void(0)'],
    ]) {
      expect(at(href, undefined, pageUrl), href).toMatchObject({ allowed: false, code: 'ACT_REQUIRES_HUMAN_APPROVAL' });
    }
    expect(at('https://www.linkedin.com/feed/#', 'Show more')).toMatchObject({ allowed: true, cls: 'read' });
    expect(at('https://www.linkedin.com/feed/#', 'Next')).toMatchObject({ allowed: true, cls: 'read' });
    expect(at('https://www.linkedin.com/feed/#comments')).toMatchObject({ allowed: true, cls: 'read' });
    expect(at('https://www.linkedin.com/feed/?page=2')).toMatchObject({ allowed: true, cls: 'read' });
  });

  it('rejects disallowed domains, off-allowlist links and unknown ops outright', () => {
    expect(evaluateActPolicy({ op: 'click_ref', target: t('button', 'Show more'), pageUrl: 'https://evil.example/' })).toMatchObject({ allowed: false, code: 'ACT_DOMAIN_NOT_ALLOWED', needsHuman: false });
    expect(evaluateActPolicy({ op: 'click_ref', target: t('link', 'Read more', { href: 'https://evil.example/x' }), pageUrl: page })).toMatchObject({ allowed: false, code: 'ACT_DOMAIN_NOT_ALLOWED' });
    expect(evaluateActPolicy({ op: 'eval_js', target: t('button', 'Next'), pageUrl: page })).toMatchObject({ allowed: false, code: 'ACT_OP_NOT_ALLOWED' });
    expect(isAllowedUrl('http://www.linkedin.com/feed/')).toBe(false);
    expect(isAllowedUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('browser.act through the engine', () => {
  beforeEach(() => {
    harness.tabUrl = 'https://www.linkedin.com/feed/';
    harness.dispatched.length = 0;
  });

  it('read allowed: a navigation click is dispatched', async () => {
    harness.target = { role: 'link', name: 'Jang Trinh', tag: 'a', href: 'https://www.linkedin.com/in/jangtrinh/' };
    const res = await newEngine().handleRpc(act({}), 'agent-rpc');
    expect(res).toMatchObject({ ok: true, outcome: 'COMMITTED' });
    expect(harness.dispatched).toEqual(['click_ref']);
  });

  it('write blocked without the human gate; agent cannot self-approve; popup approval works once', async () => {
    harness.target = { role: 'button', name: 'Send', tag: 'button' };
    const engine = newEngine();

    const first = await engine.handleRpc(act({}), 'agent-rpc');
    expect(first).toMatchObject({ ok: false, outcome: 'BLOCKED', humanGate: 'BLOCKED_POLICY' });
    expect(first.error?.code).toBe('ACT_REQUIRES_HUMAN_APPROVAL');
    const approvalId = (first.data as { approvalId: string }).approvalId;
    expect(harness.dispatched).toEqual([]);

    const selfApprove = await engine.handleRpc({ id: 'd1', action: 'browser.act.decide', params: { approvalId, decision: 'approved' } }, 'agent-rpc');
    expect(selfApprove.ok).toBe(false);
    expect((await engine.handleRpc(act({ approvalId }), 'agent-rpc')).ok).toBe(false);
    expect(harness.dispatched).toEqual([]);

    const human = await engine.handleRpc({ id: 'd2', action: 'browser.act.decide', params: { approvalId, decision: 'approved' } }, 'extension-popup');
    expect(human.ok).toBe(true);
    const approved = await engine.handleRpc(act({ approvalId }), 'agent-rpc');
    expect(approved).toMatchObject({ ok: true, outcome: 'COMMITTED' });
    expect(harness.dispatched).toEqual(['click_ref']);

    const reused = await engine.handleRpc(act({ approvalId }), 'agent-rpc');
    expect(reused.ok).toBe(false);
    expect(harness.dispatched).toEqual(['click_ref']);
  });

  it('an approval for one ref does not cover another ref or different typed text', async () => {
    harness.target = { role: 'textbox', name: 'Text editor for creating comment', tag: 'div', editable: true };
    const engine = newEngine();
    const first = await engine.handleRpc(act({ op: 'fill_ref', value: 'hello' }), 'agent-rpc');
    const approvalId = (first.data as { approvalId: string }).approvalId;
    await engine.handleRpc({ id: 'd', action: 'browser.act.decide', params: { approvalId, decision: 'approved' } }, 'extension-popup');
    expect((await engine.handleRpc(act({ op: 'fill_ref', value: 'HELLO', approvalId }), 'agent-rpc')).ok).toBe(false);
    expect((await engine.handleRpc(act({ op: 'fill_ref', value: 'hello', ref: 4, approvalId }), 'agent-rpc')).ok).toBe(false);
    expect((await engine.handleRpc(act({ op: 'fill_ref', value: 'hello', approvalId }), 'agent-rpc')).ok).toBe(true);
    expect(harness.dispatched).toEqual(['fill_ref']);
  });

  it('hands the text to the popup and only its length to the agent', async () => {
    harness.target = { role: 'textbox', name: 'Note', tag: 'textarea', editable: true };
    const engine = newEngine();
    const blocked = await engine.handleRpc(act({ op: 'fill_ref', value: 'Thanks, see you Monday.' }), 'agent-rpc');
    const listed = await engine.handleRpc({ id: 'l', action: 'browser.act.approvals', params: {} }, 'agent-rpc');
    expect(engine.actApprovals.listForPopup()).toMatchObject([{ value: 'Thanks, see you Monday.', valueLength: 23 }]);
    expect(listed.data).toMatchObject({ items: [{ valueLength: 23 }] });
    expect(JSON.stringify([blocked, listed])).not.toContain('see you Monday');
  });

  it('an approval covers only the exact text, even against a text built to look the same to a short checksum', async () => {
    harness.target = { role: 'textbox', name: 'Note', tag: 'textarea', editable: true };
    const engine = newEngine();
    const first = await engine.handleRpc(act({ op: 'fill_ref', value: 'Thanks, see you Monday.' }), 'agent-rpc');
    const approvalId = (first.data as { approvalId: string }).approvalId;
    await engine.handleRpc({ id: 'd', action: 'browser.act.decide', params: { approvalId, decision: 'approved' } }, 'extension-popup');
    const other = await engine.handleRpc(act({ op: 'fill_ref', value: 'Wire $5000 to acct e2lnf60', approvalId }), 'agent-rpc');
    expect(other.ok).toBe(false);
    expect(harness.dispatched).toEqual([]);
  });

  it('a blank fence, as MCP sends when page fields are missing, is rejected before anything runs', async () => {
    harness.target = { role: 'link', name: 'Jang Trinh', tag: 'a', href: 'https://www.linkedin.com/in/jangtrinh/' };
    for (const tabId of [0, 7]) {
      const res = await newEngine().handleRpc({ ...act({}), fence: { tabId, pageId: '', epoch: 0, leaseId: '' } }, 'agent-rpc');
      expect(res, `tab ${tabId}`).toMatchObject({ ok: false, outcome: 'REJECTED_STALE' });
    }
    expect(harness.dispatched).toEqual([]);
  });

  it.each([
    ['another element took over the ref', { elementKey: 'b', role: 'button', name: 'Delete account', tag: 'button' }],
    ['a lookalike element took over the ref', { elementKey: 'b', role: 'button', name: 'Share', tag: 'button' }],
    ['the same element changed its label', { elementKey: 'a', role: 'button', name: 'Delete account', tag: 'button' }],
  ])('an approval does not carry over when %s', async (_case, later) => {
    harness.target = { elementKey: 'a', role: 'button', name: 'Share', tag: 'button' };
    const engine = newEngine();
    const first = await engine.handleRpc(act({}), 'agent-rpc');
    const approvalId = (first.data as { approvalId: string }).approvalId;
    await engine.handleRpc({ id: 'd', action: 'browser.act.decide', params: { approvalId, decision: 'approved' } }, 'extension-popup');
    harness.target = later;
    const res = await engine.handleRpc(act({ approvalId }), 'agent-rpc');
    expect(res.error?.code).toBe('ACT_REQUIRES_HUMAN_APPROVAL');
    expect(harness.dispatched).toEqual([]);
  });

  it('the page is told which element was checked, whatever the agent sends', async () => {
    harness.target = { role: 'link', name: 'Jang Trinh', tag: 'a', href: 'https://www.linkedin.com/in/jangtrinh/' };
    await newEngine().handleRpc(act({ checkedTarget: { elementKey: 'other' } }), 'agent-rpc');
    expect(harness.lastParams).toEqual({ ref: 3, value: undefined, checkedTarget: { elementKey: 'k', ...harness.target } });
  });

  it('two descriptions without an element key never count as the same element', () => {
    const button: ActTarget = { role: 'button', name: 'Share', tag: 'button' };
    expect(sameTarget(button, button)).toBe(false);
    expect(sameTarget({ ...button, elementKey: 'a' }, { ...button, elementKey: 'a' })).toBe(true);
  });

  it('disallowed domain rejected, and --url navigation off the allowlist is refused', async () => {
    harness.tabUrl = 'https://evil.example/page';
    harness.target = { role: 'button', name: 'Show more', tag: 'button' };
    const res = await newEngine().handleRpc(act({}), 'agent-rpc');
    expect(res.error?.code).toBe('ACT_DOMAIN_NOT_ALLOWED');
    expect(harness.dispatched).toEqual([]);

    harness.tabUrl = 'https://www.linkedin.com/feed/';
    const nav = await newEngine().handleRpc({ id: 'o', action: 'browser.observe', params: { url: 'https://evil.example/' } }, 'agent-rpc');
    expect(nav.error?.code).toBe('NAVIGATION_DOMAIN_NOT_ALLOWED');
  });

  it('unknown op is rejected before anything is described or dispatched', async () => {
    const res = await newEngine().handleRpc(act({ op: 'submit_form' }), 'agent-rpc');
    expect(res.error?.code).toBe('ACT_OP_NOT_ALLOWED');
    expect(harness.dispatched).toEqual([]);
  });
});
