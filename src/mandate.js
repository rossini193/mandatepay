// Payment Mandate model — mirrors the HSP flow described for the track:
// the payer agent takes the payee's payment terms, builds a Payment Mandate,
// signs it with its wallet, and hands it to the HSP Gateway for verification
// and on-chain execution.
//
// The mandate carries a policy snapshot hash so a later auditor can prove
// WHICH policy authorised this payment, not just that a signature exists.
//
// Amount convention: ALL amounts in this codebase are integer smallest
// units (BigInt) — for USDT/USDC-style tokens that is 6 decimals, so
// 12 USDT === 12_000_000n. Floats are rejected at the boundary so a
// rounding error can never become a payment error.

import { createHash, randomUUID } from 'node:crypto';

export const HSK_CHAIN_IDS = { testnet: 133, mainnet: 177 };

/** Decimals of the settlement token (USDT/USDC-style). */
export const TOKEN_DECIMALS = 6;

/** Convert a whole-unit amount (e.g. 12 or "12") to BigInt smallest units. */
export function toBaseUnits(whole) {
  const n = typeof whole === 'bigint' ? whole : BigInt(whole);
  return n * 10n ** BigInt(TOKEN_DECIMALS);
}

/** Format BigInt smallest units back to a whole-unit decimal string. */
export function formatUnits(base) {
  const f = 10n ** BigInt(TOKEN_DECIMALS);
  const whole = base / f;
  const frac = base % f;
  if (frac === 0n) return whole.toString();
  return `${whole}.${frac.toString().padStart(TOKEN_DECIMALS, '0').replace(/0+$/, '')}`;
}

export function canonicalJson(obj) {
  // Deterministic JSON: sorted keys, no whitespace. BigInts are encoded
  // as their decimal string so amounts hash unambiguously.
  if (typeof obj === 'bigint') return JSON.stringify(obj.toString());
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Build a Payment Mandate from a payee's payment terms.
 *
 * @param {object} terms            payee-supplied payment terms
 * @param {string} terms.payee      payee agent wallet address
 * @param {bigint} terms.amount     amount in smallest units (see toBaseUnits)
 * @param {string} terms.currency   e.g. "USDT"
 * @param {string} terms.memo       what the payment is for (invoice ref)
 * @param {string} payer            payer agent wallet address
 * @param {object} opts
 * @param {number} [opts.ttlSec]    mandate time-to-live
 * @param {number} [opts.chainId]   HSK chain id (133 testnet default)
 * @param {string} [opts.policyHash] hash of the authorising policy snapshot
 */
export function buildMandate(terms, payer, opts = {}) {
  if (typeof terms.amount !== 'bigint') {
    throw new TypeError('mandate amount must be a BigInt in smallest units (use toBaseUnits)');
  }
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
  mandate.termsHash = sha256Hex(canonicalJson({
    payee: mandate.payee, amount: mandate.amount, currency: mandate.currency, memo: mandate.memo,
  }));
  mandate.digest = sha256Hex(canonicalJson(mandateCore(mandate)));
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
      amount: mandate.amount.toString(), // already integer smallest units
      currency: mandate.currency,
      termsHash: `0x${mandate.termsHash}`,
      expiresAt: Math.floor(mandate.expiresAt / 1000),
      nonce: mandate.nonce,
    },
  };
}
