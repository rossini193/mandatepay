// Payer / payee agents and the end-to-end A2A settlement flow.
//
// Flow (matches the track brief):
//   1. Payee agent issues payment terms for a delivered (or to-be-delivered) service.
//   2. Payer agent builds a Payment Mandate from the terms.
//   3. Policy engine evaluates the mandate: ALLOW / HOLD / DENY.
//   4. Payer wallet signs the mandate (mock signer in the demo; ethers signer in prod).
//   5a. ALLOW -> submit to HSP Gateway -> settled -> receipt recorded.
//   5b. HOLD  -> mandate is signed but parked; released only when the payee
//                presents a delivery proof whose hash matches the terms.
//   5c. DENY  -> no signature; payee receives the policy reason.
//
// The HOLD path is the escrow behaviour we run in production agent markets:
// funds move only against proof of delivery.

import { createHmac } from 'node:crypto';
import { buildMandate, toTypedData, sha256Hex } from './mandate.js';

/** Demo signer: HMAC stand-in for a wallet key. Prod: ethers Wallet.signTypedData. */
export function mockSigner(secret) {
  return {
    async sign(mandate) {
      return createHmac('sha256', secret).update(mandate.digest).digest('hex');
    },
  };
}

export class PayeeAgent {
  constructor(address) {
    this.address = address;
  }

  /** Issue payment terms for a service. deliveryProof: content the payer can verify. */
  issueTerms({ amount, currency, memo, deliveryProof }) {
    return {
      payee: this.address,
      amount,
      currency,
      memo,
      deliveryProofHash: deliveryProof ? sha256Hex(deliveryProof) : null,
    };
  }
}

export class PayerAgent {
  constructor({ address, policyEngine, gateway, signer, policyHash }) {
    this.address = address;
    this.policy = policyEngine;
    this.gateway = gateway;
    this.signer = signer;
    this.policyHash = policyHash;
    this.held = new Map(); // mandateId -> { mandate, signature, terms }
    this.receipts = [];
  }

  /** Main entry: take payee terms, run the full flow. */
  async pay(terms) {
    const mandate = buildMandate(terms, this.address, { policyHash: this.policyHash });
    const { decision, reasons } = this.policy.evaluate(mandate);
    const record = { mandateId: mandate.id, amount: terms.amount, payee: terms.payee, decision, reasons };

    if (decision === 'DENY') return { ...record, status: 'DENIED' };

    const signature = await this.signer.sign(mandate);
    record.typedData = toTypedData(mandate);

    if (decision === 'HOLD') {
      this.held.set(mandate.id, { mandate, signature, terms });
      return { ...record, status: 'HELD_PENDING_DELIVERY_PROOF' };
    }

    const receipt = await this.gateway.submitMandate({ mandate, signature });
    this.policy.recordSettlement(terms.amount);
    this.receipts.push(receipt);
    return { ...record, status: 'SETTLED', receipt };
  }

  /** Release a held mandate once the payee proves delivery. */
  async release(mandateId, deliveryProof) {
    const held = this.held.get(mandateId);
    if (!held) throw new Error(`no held mandate ${mandateId}`);
    if (sha256Hex(deliveryProof) !== held.terms.deliveryProofHash) {
      return { mandateId, status: 'RELEASE_REJECTED', reasons: ['delivery proof hash mismatch'] };
    }
    const receipt = await this.gateway.submitMandate({ mandate: held.mandate, signature: held.signature });
    this.policy.recordSettlement(held.terms.amount);
    this.held.delete(mandateId);
    this.receipts.push(receipt);
    return { mandateId, status: 'SETTLED_AFTER_PROOF', decision: 'HOLD', reasons: ['delivery proof verified against terms hash'], receipt };
  }
}
