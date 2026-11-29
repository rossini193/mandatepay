// Payer / payee agents and the end-to-end A2A settlement flow.
//
// Flow (matches the track brief):
//   1. Payee agent issues payment terms for a delivered (or to-be-delivered) service.
//   2. Payer agent builds a Payment Mandate from the terms.
//   3. Policy engine evaluates the mandate: ALLOW / HOLD / DENY.
//   4. Payer wallet signs the mandate (mock signer in the demo; ethers signer in prod).
//   5a. ALLOW -> submit to HSP Gateway -> settled -> receipt recorded.
//   5b. HOLD  -> mandate is signed but parked; released only when the payee
//                presents a delivery proof that matches the commitment
//                bound to THIS mandate (see below).
//   5c. DENY  -> no signature, no budget reservation; payee gets the reason.
//
// The HOLD path is the escrow behaviour we run in production agent markets:
// funds move only against proof of delivery.
//
// Roles:
//   - Payer agent (this class) is the ONLY actor that can release or cancel
//     its own held mandates — held state lives in the payer's own ledger.
//   - Payee agent's only power is presenting the delivery proof.
//   - The policy engine is the only actor that can move budget between
//     reserved and settled.
//
// Mandate state machine (per mandate id):
//   ISSUED --evaluate--> DENIED (terminal; nothing signed, nothing reserved)
//   ISSUED --evaluate--> SETTLED (ALLOW: reserved -> submitted -> settled)
//   ISSUED --evaluate--> HELD (HOLD: reserved, parked awaiting proof)
//   HELD --valid proof--> SETTLED_AFTER_PROOF (reservation commits to settled)
//   HELD --wrong proof--> HELD (RELEASE_REJECTED: NO state change, NO funds move)
//   HELD --payer cancel--> CANCELLED (reservation freed; in this off-chain
//                          demo no funds were transferred for a hold, so
//                          cancelling IS the full refund path — see README
//                          Security & Limitations for the on-chain caveat)
//   Any second release/cancel of a terminal mandate is rejected: a mandate
//   settles exactly once and yields exactly one receipt.
//
// Delivery-proof binding:
//   At terms time the payee commits sha256(proof). At HOLD time the payer
//   binds that commitment to this specific mandate:
//     proofCommit = sha256(mandateId : payee : sha256(proof))
//   Release requires a proof whose bound hash matches, so a proof harvested
//   from one order cannot release a different order, even for the same
//   payee and the same delivered content. TRUST ASSUMPTION (explicit): the
//   proof content is still a bearer secret in this demo — whoever learns it
//   can present it. Production should replace it with a payee-signed
//   delivery attestation (EIP-712) verified against the payee's key; see
//   README Security & Limitations.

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
  constructor({ address, policyEngine, gateway, signer, policyHash, chainId }) {
    this.address = address;
    this.policy = policyEngine;
    this.gateway = gateway;
    this.signer = signer;
    this.policyHash = policyHash;
    this.chainId = chainId; // undefined -> buildMandate default (testnet 133)
    this.held = new Map(); // mandateId -> { mandate, signature, terms, proofCommit }
    this.receipts = [];
    this.settledIds = new Set(); // mandateIds that already produced a receipt
  }

  _recordReceipt(receipt) {
    if (this.settledIds.has(receipt.mandateId)) {
      throw new Error(`duplicate receipt for mandate ${receipt.mandateId} rejected`);
    }
    this.settledIds.add(receipt.mandateId);
    this.receipts.push(receipt);
  }

  /** Main entry: take payee terms, run the full flow. */
  async pay(terms) {
    const mandate = buildMandate(terms, this.address, { policyHash: this.policyHash, chainId: this.chainId });
    const { decision, reasons } = this.policy.evaluate(mandate);
    const record = { mandateId: mandate.id, amount: terms.amount, payee: terms.payee, decision, reasons };

    if (decision === 'DENY') return { ...record, status: 'DENIED' };

    // Reserve budget BEFORE signing/execution, so concurrent mandates
    // cannot jointly overspend the daily budget.
    this.policy.reserve(terms.amount);
    let signature;
    try {
      signature = await this.signer.sign(mandate);
    } catch (e) {
      this.policy.releaseReservation(terms.amount);
      throw e;
    }
    record.typedData = toTypedData(mandate);

    if (decision === 'HOLD') {
      const proofCommit = sha256Hex(`${mandate.id}:${mandate.payee}:${terms.deliveryProofHash ?? ''}`);
      this.held.set(mandate.id, { mandate, signature, terms, proofCommit });
      return { ...record, status: 'HELD_PENDING_DELIVERY_PROOF' };
    }

    try {
      const receipt = await this.gateway.submitMandate({ mandate, signature });
      this._recordReceipt(receipt);
      this.policy.commitReservation(terms.amount);
      return { ...record, status: 'SETTLED', receipt };
    } catch (e) {
      this.policy.releaseReservation(terms.amount);
      throw e;
    }
  }

  /** Release a held mandate once the payee proves delivery. Payer-side only. */
  async release(mandateId, deliveryProof) {
    const held = this.held.get(mandateId);
    if (!held) throw new Error(`no held mandate ${mandateId} (already settled, cancelled, or unknown)`);
    const bound = sha256Hex(`${mandateId}:${held.mandate.payee}:${sha256Hex(deliveryProof)}`);
    if (bound !== held.proofCommit) {
      // Wrong proof: NO state change, NO funds move, reservation stays.
      return { mandateId, status: 'RELEASE_REJECTED', decision: 'HOLD', reasons: ['delivery proof does not match the commitment bound to this mandate'] };
    }
    const receipt = await this.gateway.submitMandate({ mandate: held.mandate, signature: held.signature });
    this._recordReceipt(receipt);
    this.policy.commitReservation(held.terms.amount);
    this.held.delete(mandateId);
    return { mandateId, status: 'SETTLED_AFTER_PROOF', decision: 'HOLD', reasons: ['delivery proof verified against the commitment bound to this mandate'], receipt };
  }

  /**
   * Cancel a held mandate before release. Payer-side only.
   * Frees the budget reservation. In this off-chain demo a hold never
   * transferred funds, so cancellation is a full refund by construction.
   */
  async cancel(mandateId) {
    const held = this.held.get(mandateId);
    if (!held) throw new Error(`no held mandate ${mandateId} (already settled, cancelled, or unknown)`);
    this.policy.releaseReservation(held.terms.amount);
    this.held.delete(mandateId);
    return { mandateId, status: 'CANCELLED', decision: 'HOLD', reasons: ['cancelled by payer before release; budget reservation freed, no funds had moved'] };
  }
}
