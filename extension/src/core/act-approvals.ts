import { sha256Hex } from '../../../shared/hash.js';
import type { CallerOrigin } from '../../../shared/rpc-envelope.js';
import { sameTarget, type ActOp, type ActTarget } from './act-policy.js';

const APPROVAL_TTL_MS = 120_000;

export interface ActApproval {
  approvalId: string;
  op: ActOp;
  ref: number;
  tabId: number;
  epoch: number;
  pageUrl: string;
  target: ActTarget;
  valueLength?: number;
  valueDigest?: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'used';
  createdAt: number;
}

/** What the popup shows: the approval plus the text itself, so a person can read what will be typed. */
export interface PopupActApproval extends ActApproval {
  value?: string;
}

/** Binds an approval to the exact text without storing it twice. JSON keeps lone surrogates distinct. */
export function digestValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return sha256Hex(JSON.stringify(value));
}

/**
 * Per-call human approvals for write acts. In memory only: an MV3 worker restart drops
 * every pending or approved entry, which fails closed. Approvals are single-use, expire
 * after two minutes, bind to (op, element as shown, ref, tab, epoch, value) and only
 * `extension-popup` may decide.
 */
export class ActApprovalStore {
  private readonly items = new Map<string, ActApproval>();
  /** Kept apart from `items`, which agents can list. Dropped once a person has decided. */
  private readonly texts = new Map<string, string>();
  private counter = 0;

  constructor(private readonly now: () => number = Date.now) {}

  request(input: Omit<ActApproval, 'approvalId' | 'status' | 'createdAt'>, text?: string): ActApproval {
    this.prune();
    this.counter += 1;
    const approval: ActApproval = {
      ...input,
      approvalId: `act_${this.now().toString(36)}_${this.counter}`,
      status: 'pending',
      createdAt: this.now(),
    };
    this.items.set(approval.approvalId, approval);
    if (text !== undefined) this.texts.set(approval.approvalId, text);
    return approval;
  }

  list(): ActApproval[] {
    this.prune();
    return [...this.items.values()].filter((a) => a.status === 'pending' || a.status === 'approved');
  }

  /** For the extension popup only. */
  listForPopup(): PopupActApproval[] {
    return this.list().map((a) => ({ ...a, value: this.texts.get(a.approvalId) }));
  }

  decide(approvalId: string, decision: 'approved' | 'rejected', origin: CallerOrigin): { ok: boolean; message: string } {
    if (origin !== 'extension-popup') {
      return { ok: false, message: 'Only a human in the extension popup can decide write actions.' };
    }
    this.prune();
    const item = this.items.get(approvalId);
    if (!item || item.status !== 'pending') return { ok: false, message: 'No pending approval with that id.' };
    item.status = decision;
    this.texts.delete(approvalId);
    return { ok: true, message: decision };
  }

  /** Consumes an approved entry if it matches this exact call. */
  consume(approvalId: string, call: { op: ActOp; ref: number; tabId: number; epoch: number; value?: string; target: ActTarget }): boolean {
    this.prune();
    const item = this.items.get(approvalId);
    if (!item || item.status !== 'approved') return false;
    const matches =
      item.op === call.op &&
      item.ref === call.ref &&
      item.tabId === call.tabId &&
      item.epoch === call.epoch &&
      sameTarget(item.target, call.target) &&
      item.valueDigest === digestValue(call.value);
    if (!matches) return false;
    item.status = 'used';
    return true;
  }

  private prune(): void {
    const cutoff = this.now() - APPROVAL_TTL_MS;
    for (const [id, a] of this.items) {
      if (a.createdAt < cutoff || a.status === 'used' || a.status === 'rejected') {
        this.items.delete(id);
        this.texts.delete(id);
      }
    }
  }
}
