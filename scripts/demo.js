// End-to-end demo against the mock HSP Gateway.
// Scenario (this is also the demo-video script):
//   A research agent (payer) hires a data agent (payee) on an agent market.
//   1. Small invoice (12 USDT)          -> ALLOW, settles instantly.
//   2. Large invoice (240 USDT)         -> HOLD, released only after the
//                                          payee presents the delivery proof.
//   3. Wrong delivery proof             -> release rejected, nothing moves.
//   4. Correct delivery proof           -> released and settled.
//   5. Invoice above the per-pay cap    -> DENY with a policy reason.
//   Guard checks (audit hardening):
//   6. Double release of a settled mandate      -> rejected.
//   7. Replay of a signed mandate at the gateway -> rejected.
//   8. Escrow holds count against the daily budget BEFORE settlement;
//      cancelling a hold frees the reservation again.
// All amounts are BigInt smallest units (6 decimals) — see src/mandate.js.
// Run: node scripts/demo.js
// Env: MANDATEPAY_GATEWAY_MODE=mock (default; the only wired mode today)
//      HSK_NETWORK=testnet (default) | mainnet — selects the mandate chain id.

import { PolicyEngine } from '../src/policy.js';
import { MockHspGateway } from '../src/hspClient.js';
import { PayerAgent, PayeeAgent, mockSigner } from '../src/agent.js';
import { buildMandate, canonicalJson, formatUnits, sha256Hex, toBaseUnits, HSK_CHAIN_IDS } from '../src/mandate.js';

const mode = process.env.MANDATEPAY_GATEWAY_MODE ?? 'mock';
if (mode !== 'mock') {
  throw new Error(`MANDATEPAY_GATEWAY_MODE=${mode}: live gateway is not wired yet (see README, Integration Status). Use mock.`);
}
const network = process.env.HSK_NETWORK ?? 'testnet';
const chainId = HSK_CHAIN_IDS[network];
if (chainId === undefined) throw new Error(`unknown HSK_NETWORK "${network}" (testnet|mainnet)`);

const PAYER = '0x1111111111111111111111111111111111111111';
const PAYEE = '0x2222222222222222222222222222222222222222';

const policyDoc = {
  currency: 'USDT',
  chainId,
  perPaymentCap: toBaseUnits(500),
  dailyBudget: toBaseUnits(1000),
  holdAbove: toBaseUnits(100),
  allowlist: [PAYEE],
  maxMandateTtlSec: 3600,
};

const policy = new PolicyEngine(policyDoc);
const payer = new PayerAgent({
  address: PAYER,
  policyEngine: policy,
  gateway: new MockHspGateway(),
  signer: mockSigner('demo-payer-secret'),
  policyHash: sha256Hex(canonicalJson(policyDoc)),
  chainId,
});
const payee = new PayeeAgent(PAYEE);

const show = (label, r) =>
  console.log(`\n${label}\n  -> ${r.status} | decision=${r.decision} | ${r.reasons.join('; ')}` +
    (r.receipt ? `\n  -> tx=${r.receipt.txHash} (${r.receipt.proof})` : ''));

const showRejected = (label, e) => console.log(`\n${label}\n  -> REJECTED | ${e.message}`);

// 1. Small invoice: instant settlement
const t1 = payee.issueTerms({ amount: toBaseUnits(12), currency: 'USDT', memo: 'market-scan report #1', deliveryProof: 'report-1-content' });
show('1) Pay 12 USDT for a market-scan report', await payer.pay(t1));

// 2. Large invoice: held until delivery proof (240 USDT is now RESERVED
//    against the daily budget, before any funds move)
const t2 = payee.issueTerms({ amount: toBaseUnits(240), currency: 'USDT', memo: 'full diligence pack #2', deliveryProof: 'diligence-pack-2-content' });
const held = await payer.pay(t2);
show('2) Pay 240 USDT for a diligence pack (above hold threshold)', held);

// 3. Wrong proof first: rejected — no state change, no funds move
show('3) Release with WRONG delivery proof', await payer.release(held.mandateId, 'forged-content'));

// 4. Correct proof: released and settled
show('4) Release with correct delivery proof', await payer.release(held.mandateId, 'diligence-pack-2-content'));

// 5. Over the per-payment cap: denied before signing
const t3 = payee.issueTerms({ amount: toBaseUnits(900), currency: 'USDT', memo: 'over-cap invoice', deliveryProof: 'x' });
show('5) Pay 900 USDT (exceeds 500 per-payment cap)', await payer.pay(t3));

// 6. Double release: the mandate already settled; a second release is rejected
try {
  await payer.release(held.mandateId, 'diligence-pack-2-content');
  console.log('\n6) Release the same mandate a second time\n  -> UNEXPECTEDLY ACCEPTED');
} catch (e) {
  showRejected('6) Release the same mandate a second time', e);
}

// 7. Gateway replay: resubmitting one signed mandate settles it exactly once
{
  const gw = new MockHspGateway();
  const m = buildMandate(
    { payee: PAYEE, amount: toBaseUnits(5), currency: 'USDT', memo: 'replay check' },
    PAYER, { chainId },
  );
  const sig = await mockSigner('demo-payer-secret').sign(m);
  await gw.submitMandate({ mandate: m, signature: sig });
  try {
    await gw.submitMandate({ mandate: m, signature: sig });
    console.log('\n7) Replay the same signed mandate at the gateway\n  -> UNEXPECTEDLY ACCEPTED');
  } catch (e) {
    showRejected('7) Replay the same signed mandate at the gateway', e);
  }
}

// 8. Budget reservation: with a 300 USDT daily budget, a 240 USDT HOLD
//    reserves budget before settlement, so a further 120 USDT is denied;
//    cancelling the hold frees the reservation and the 120 USDT can proceed.
{
  const policy2 = new PolicyEngine({
    currency: 'USDT', chainId,
    perPaymentCap: toBaseUnits(500), dailyBudget: toBaseUnits(300), holdAbove: toBaseUnits(100),
    allowlist: [PAYEE], maxMandateTtlSec: 3600,
  });
  const payer2 = new PayerAgent({
    address: PAYER, policyEngine: policy2, gateway: new MockHspGateway(),
    signer: mockSigner('demo-payer-secret'), policyHash: sha256Hex('policy-2'), chainId,
  });
  const h = await payer2.pay(payee.issueTerms({ amount: toBaseUnits(240), currency: 'USDT', memo: 'reservation check A', deliveryProof: 'a' }));
  show('8a) Budget 300: pay 240 USDT (goes to HOLD, budget reserved)', h);
  show('8b) Budget 300: pay 120 USDT while 240 is still held', await payer2.pay(
    payee.issueTerms({ amount: toBaseUnits(120), currency: 'USDT', memo: 'reservation check B', deliveryProof: 'b' })));
  show('8c) Cancel the held 240 USDT mandate (reservation freed)', await payer2.cancel(h.mandateId));
  show('8d) Budget 300: pay 120 USDT after the cancel', await payer2.pay(
    payee.issueTerms({ amount: toBaseUnits(120), currency: 'USDT', memo: 'reservation check B', deliveryProof: 'b' })));
}

console.log(`\nSettled receipts: ${payer.receipts.length} | Settled today: ${formatUnits(policy.spentToday())} USDT` +
  ` | Reserved: ${formatUnits(policy.reservedToday())} USDT | Committed: ${formatUnits(policy.committedToday())} USDT`);
