// Spending-policy engine for the payer agent.
//
// A human (the wallet owner) sets a policy once; the agent may then pay
// autonomously ONLY inside that policy. Every mandate is evaluated before
// signing and the decision (with reasons) is recorded in the receipt, which
// is what makes the agent's spending auditable after the fact.
//
// Decision outcomes:
//   ALLOW  - sign and submit to the HSP Gateway immediately
//   HOLD   - sign but keep in escrow-style hold until delivery proof arrives
//   DENY   - refuse to sign; the payee gets a machine-readable reason

export class PolicyEngine {
  /**
   * @param {object} policy
   * @param {string} policy.currency            e.g. "USDT"
   * @param {number} policy.perPaymentCap       max amount per single mandate
   * @param {number} policy.dailyBudget         max total settled per UTC day
   * @param {number} policy.holdAbove           amounts above this are HELD pending delivery proof
   * @param {string[]} policy.allowlist         payee agent addresses allowed to be paid ([] = deny all)
   * @param {number} policy.maxMandateTtlSec    max allowed time-to-live on a mandate
   */
  constructor(policy) {
    this.policy = policy;
    this.spentByDay = new Map(); // "YYYY-MM-DD" -> settled amount
  }

  dayKey(ts = Date.now()) {
    return new Date(ts).toISOString().slice(0, 10);
  }

  spentToday() {
    return this.spentByDay.get(this.dayKey()) ?? 0;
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
    if (!p.allowlist.includes(mandate.payee)) {
      return { decision: 'DENY', reasons: [`payee ${mandate.payee} not on allowlist`] };
    }
    if (mandate.amount > p.perPaymentCap) {
      return { decision: 'DENY', reasons: [`amount ${mandate.amount} exceeds per-payment cap ${p.perPaymentCap}`] };
    }
    if (this.spentToday() + mandate.amount > p.dailyBudget) {
      return {
        decision: 'DENY',
        reasons: [`daily budget exceeded: spent ${this.spentToday()} + ${mandate.amount} > ${p.dailyBudget}`],
      };
    }
    const ttlSec = (mandate.expiresAt - mandate.issuedAt) / 1000;
    if (ttlSec > p.maxMandateTtlSec) {
      return { decision: 'DENY', reasons: [`mandate TTL ${ttlSec}s exceeds max ${p.maxMandateTtlSec}s`] };
    }
    if (mandate.amount > p.holdAbove) {
      decision = 'HOLD';
      reasons.push(`amount ${mandate.amount} above hold threshold ${p.holdAbove}: escrow hold until delivery proof`);
    }
    reasons.push('within caps, budget, allowlist and TTL');
    return { decision, reasons };
  }

  /** Record a settlement against the daily budget (call on final settlement only). */
  recordSettlement(amount) {
    const k = this.dayKey();
    this.spentByDay.set(k, (this.spentByDay.get(k) ?? 0) + amount);
  }
}
