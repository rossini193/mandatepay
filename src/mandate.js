// Payment Mandate model — mirrors the HSP flow described for the track:
// the payer agent takes the payee's payment terms, builds a Payment Mandate,
// signs it with its wallet, and hands it to the HSP Gateway for verification
// and on-chain execution.
//
// The mandate carries a policy snapshot hash so a later auditor can prove
// WHICH policy authorised this payment, not just that a signature exists.

import { createHash, randomUUID } from 'node:crypto';

export const HSK_CHAIN_IDS = { testnet: 133, mainnet: 177 };

function canonical(obj) {
  // Deterministic JSON: sorted keys, no whitespace.
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(canonical).join(',')}]`;
  return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Build a Payment Mandate from a payee's payment terms.
 *
 * @param {object} terms          payee-supplied payment terms
 * @param {string} terms.payee    payee agent wallet address
 * @param {number} terms.amount   amount in `currency` units
 * @param {string} terms.currency e.g. "USDT"
 * @param {string} terms.memo     what the payment is for (invoice ref)
 * @param {string} payer          payer agent wallet address
 * @param {object} opts
 * @param {number} [opts.ttlSec]  mandate time-to-live
 * @param {number} [opts.chainId] HSK chain id (133 testnet default)
 * @param {string} [opts.policyHash] hash of the authorising policy snapshot
 */
export function buildMandate(terms, payer, opts = {}) {
  const now = Date.now();
  const mandate = {
    id: randomUUID(),
    version: 'hsp-mandate-1',
    payer,
    payee: terms.payee,
    amount: terms.amount,
    currency: terms.currency,
    memo: terms.memo ?? '',
    issuedAt: now,
    expiresAt: now + (opts.ttlSec ?? 900) * 1000,
    chainId: opts.chainId ?? HSK_CHAIN_IDS.testnet,
    policyHash: opts.policyHash ?? null,
    nonce: randomUUID(),
  };
  mandate.termsHash = sha256Hex(canonical({
    payee: mandate.payee, amount: mandate.amount, currency: mandate.currency, memo: mandate.memo,
  }));
  mandate.digest = sha256Hex(canonical(mandateCore(mandate)));
  return mandate;
}

function mandateCore(m) {
  const { digest, termsHash, ...rest } = m;
  return rest;
}

/**
 * EIP-712-style typed-data payload for wallet signing.
 * The real signer (ethers/viem) consumes this shape directly; the mock
 * signer used in the demo signs the digest instead.
 */
export function toTypedData(mandate) {
  return {
    domain: { name: 'HSP Payment Mandate', version: '1', chainId: mandate.chainId },
    types: {
      PaymentMandate: [
        { name: 'id', type: 'string' },
        { name: 'payer', type: 'address' },
        { name: 'payee', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'currency', type: 'string' },
        { name: 'termsHash', type: 'bytes32' },
        { name: 'expiresAt', type: 'uint256' },
        { name: 'nonce', type: 'string' },
      ],
    },
    primaryType: 'PaymentMandate',
    message: {
      id: mandate.id,
      payer: mandate.payer,
      payee: mandate.payee,
      amount: String(Math.round(mandate.amount * 1e6)), // 6-dec base units, USDT-style
      currency: mandate.currency,
      termsHash: `0x${mandate.termsHash}`,
      expiresAt: Math.floor(mandate.expiresAt / 1000),
      nonce: mandate.nonce,
    },
  };
}
