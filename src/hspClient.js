// HSP Gateway client.
//
// HSP (HashKey Settlement Platform) is x402-compatible: the payer presents a
// signed Payment Mandate, the Gateway verifies it and executes the on-chain
// payment, and the resulting tx hash becomes the auditable settlement proof.
//
// Two adapters:
//  - MockHspGateway (default): deterministic in-process stand-in so the full
//    agent flow runs today, before Gateway API access is confirmed.
//  - HttpHspGateway: thin fetch-based adapter stub. The HSP user manual is
//    distributed via HashFans (top menu) per the hackathon page; endpoint
//    paths/auth must be confirmed from that manual before wiring live calls.

import { sha256Hex } from './mandate.js';

export class MockHspGateway {
  constructor() {
    this.settled = new Map(); // mandateId -> receipt
  }

  /** Verify a signed mandate and "execute" the payment. */
  async submitMandate({ mandate, signature }) {
    if (!signature) throw new Error('gateway: missing wallet signature');
    if (Date.now() > mandate.expiresAt) throw new Error('gateway: mandate expired');
    if (this.settled.has(mandate.id)) {
      // Replay protection: a signed mandate settles exactly once. A second
      // submission of the same mandate id is rejected, never re-settled,
      // so no duplicate receipt can ever be issued for it.
      throw new Error('gateway: mandate already settled (replay rejected)');
    }
    const txHash = `0x${sha256Hex(`mock-tx:${mandate.id}:${mandate.nonce}`)}`;
    const receipt = {
      mandateId: mandate.id,
      txHash,
      chainId: mandate.chainId,
      status: 'SETTLED',
      settledAt: Date.now(),
      proof: `hsp://receipt/${mandate.id}`,
    };
    this.settled.set(mandate.id, receipt);
    return receipt;
  }

  async getReceipt(mandateId) {
    return this.settled.get(mandateId) ?? null;
  }
}

export class HttpHspGateway {
  constructor({ baseUrl, apiKey } = {}) {
    // Endpoint/auth are NOT yet confirmed from the HSP manual; env vars let
    // the operator pre-stage them without code changes. submitMandate still
    // refuses to run until the manual's paths + auth are wired deliberately.
    this.baseUrl = baseUrl ?? process.env.HSP_GATEWAY_URL ?? null;
    this.apiKey = apiKey ?? process.env.HSP_API_KEY ?? null;
  }

  async submitMandate() {
    throw new Error(
      'HttpHspGateway not wired yet: confirm endpoint paths + auth from the HSP manual (HashFans) first.',
    );
  }
}
