// Spending-policy engine for the payer agent.
//
// A human (the wallet owner) sets a policy once; the agent may then pay
// autonomously ONLY inside that policy. Every mandate is evaluated before
// signing and the decision (with reasons) is recorded in the receipt, which
// is what makes the agent's spending auditable after the fact.
//
// The policy binds: currency, chain, payee (allowlist), amount (per-payment
// cap + daily budget) and expiry (max mandate TTL). A mandate that differs
// on ANY bound field is denied.
//
// Budget accounting:
//   - All amounts are BigInt smallest units (6 decimals, USDT-style).
//   - The daily budget is enforced against COMMITTED spend =
//     settled + reserved. An amount is RESERVED atomically at decision
//     time — before any payment executes — so two in-flight mandates can
//     never each pass the check and together exceed the budget.
//   - A reservation converts to settled on final settlement
//     (commitReservation) or is freed on cancel / execution failure
//     (releaseReservation). Amounts parked in escrow-style HOLD therefore
//     count against the budget for as long as they are held.
//   - The budget day is the UTC calendar day; the budget resets at
//     00:00 UTC. (Operators who need a local-time budget must say so in
//     the policy — the reset rule is deliberately explicit, not implied.)
//
// Decision outcomes:
//   ALLOW  - sign and submit to the HSP Gateway immediately
//   HOLD   - sign but keep in escrow-style hold until delivery proof arrives
//   DENY   - refuse to sign; the payee gets a machine-readable reason

import { formatUnits } from './mandate.js';

function requireBigInt(name, v) {
  if (typeof v !== 'bigint') {
    throw new TypeError(`policy.${name} must be a BigInt in smallest units (use toBaseUnits)`);
  }
  return v;
}

export class PolicyEngine {
  /**
   * @param {object} policy
   * @param {string} policy.currency          e.g. "USDT"
   * @param {number} policy.chainId           chain the policy authorises (133 = HSK testnet)
   * @param {bigint} policy.perPaymentCap     max amount per single mandate (smallest units)
   * @param {bigint} policy.dailyBudget       max total committed per UTC day (smallest units)
   * @param {bigint} policy.holdAbove         amounts above this are HELD pending delivery proof
   * @param {string[]} policy.allowlist       payee agent addresses allowed to be paid ([] = deny all)
   * @param {number} policy.maxMandateTtlSec  max allowed time-to-live on a mandate
   */
  constructor(policy) {
    requireBigInt('perPaymentCap', policy.perPaymentCap);
    requireBigInt('dailyBudget', policy.dailyBudget);
    requireBigInt('holdAbove', policy.holdAbove);
    this.policy = policy;
    this.settledByDay = new Map(); // "YYYY-MM-DD" (UTC) -> settled amount (BigInt)
    this.reservedByDay = new Map(); // "YYYY-MM-DD" (UTC) -> reserved, not yet settled (BigInt)
  }

  dayKey(ts = Date.now()) {
    return new Date(ts).toISOString().slice(0, 10); // UTC calendar day
  }

  /** Amount finally settled today (UTC). */
  spentToday() {
    return this.settledByDay.get(this.dayKey()) ?? 0n;
  }

  /** Amount reserved today (UTC) but not yet settled (incl. escrow holds). */
  reservedToday() {
    return this.reservedByDay.get(this.dayKey()) ?? 0n;
  }

  /** Settled + reserved: what the daily budget is enforced against. */
  committedToday() {
    return this.spentToday() + this.reservedToday();
  }

  /**
   * Evaluate a payment mandate against the policy.
   * @returns {{decision: 'ALLOW'|'HOLD'|'DENY', reasons: string[]}}
   */
  evaluate(mandate) {
    const p = this.policy;
    const reasons = [];
    let decision = 'ALLOW';

    if (mandate.currency !== p.currency) {
      return { decision: 'DENY', reasons: [`currency ${mandate.currency} not in policy (${p.currency})`] };
    }
    if (p.chainId !== undefined && mandate.chainId !== p.chainId) {
      return { decision: 'DENY', reasons: [`chain ${mandate.chainId} not in policy (${p.chainId})`] };
    }
    if (!p.allowlist.includes(mandate.payee)) {
      return { decision: 'DENY', reasons: [`payee ${mandate.payee} not on allowlist`] };
    }
    if (mandate.amount > p.perPaymentCap) {
      return {
        decision: 'DENY',
        reasons: [`amount ${formatUnits(mandate.amount)} exceeds per-payment cap ${formatUnits(p.perPaymentCap)}`],
      };
    }
    if (this.committedToday() + mandate.amount > p.dailyBudget) {
      return {
        decision: 'DENY',
        reasons: [
          `daily budget exceeded: committed ${formatUnits(this.committedToday())} ` +
          `(settled ${formatUnits(this.spentToday())} + reserved ${formatUnits(this.reservedToday())}) ` +
          `+ ${formatUnits(mandate.amount)} > ${formatUnits(p.dailyBudget)}`,
        ],
      };
    }
    const ttlSec = (mandate.expiresAt - mandate.issuedAt) / 1000;
    if (ttlSec > p.maxMandateTtlSec) {
      return { decision: 'DENY', reasons: [`mandate TTL ${ttlSec}s exceeds max ${p.maxMandateTtlSec}s`] };
    }
    if (mandate.amount > p.holdAbove) {
      decision = 'HOLD';
      reasons.push(`amount ${formatUnits(mandate.amount)} above hold threshold ${formatUnits(p.holdAbove)}: escrow hold until delivery proof`);
    }
    reasons.push('within caps, budget, allowlist, chain and TTL');
    return { decision, reasons };
  }

  /** Reserve budget for an ALLOW/HOLD mandate. Call BEFORE payment execution. */
  reserve(amount) {
    const k = this.dayKey();
    this.reservedByDay.set(k, (this.reservedByDay.get(k) ?? 0n) + amount);
  }

  /** Convert a reservation into settled spend (call on final settlement only). */
  commitReservation(amount) {
    const k = this.dayKey();
    const reserved = this.reservedByDay.get(k) ?? 0n;
    if (amount > reserved) throw new Error('commitReservation exceeds reserved amount');
    this.reservedByDay.set(k, reserved - amount);
    this.settledByDay.set(k, (this.settledByDay.get(k) ?? 0n) + amount);
  }

  /** Free a reservation without settling (cancel, or execution failed). */
  releaseReservation(amount) {
    const k = this.dayKey();
    const reserved = this.reservedByDay.get(k) ?? 0n;
    if (amount > reserved) throw new Error('releaseReservation exceeds reserved amount');
    this.reservedByDay.set(k, reserved - amount);
  }
}
