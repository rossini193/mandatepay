// End-to-end demo against the mock HSP Gateway.
// Scenario (this is also the demo-video script):
//   A research agent (payer) hires a data agent (payee) on an agent market.
//   1. Small invoice (12 USDT)          -> ALLOW, settles instantly.
//   2. Large invoice (240 USDT)         -> HOLD, released only after the
//                                          payee presents the delivery proof.
//   3. Invoice above the per-pay cap    -> DENY with a policy reason.
//   4. Wrong delivery proof             -> release rejected.
// Run: node scripts/demo.js

import { PolicyEngine } from '../src/policy.js';
import { MockHspGateway } from '../src/hspClient.js';
import { PayerAgent, PayeeAgent, mockSigner } from '../src/agent.js';
import { sha256Hex } from '../src/mandate.js';

const PAYER = '0x1111111111111111111111111111111111111111';
const PAYEE = '0x2222222222222222222222222222222222222222';

const policyDoc = {
  currency: 'USDT',
  perPaymentCap: 500,
  dailyBudget: 1000,
  holdAbove: 100,
  allowlist: [PAYEE],
  maxMandateTtlSec: 3600,
};

const payer = new PayerAgent({
  address: PAYER,
  policyEngine: new PolicyEngine(policyDoc),
  gateway: new MockHspGateway(),
  signer: mockSigner('demo-payer-secret'),
  policyHash: sha256Hex(JSON.stringify(policyDoc)),
});
const payee = new PayeeAgent(PAYEE);

const show = (label, r) =>
  console.log(`\n${label}\n  -> ${r.status} | decision=${r.decision} | ${r.reasons.join('; ')}` +
    (r.receipt ? `\n  -> tx=${r.receipt.txHash} (${r.receipt.proof})` : ''));

// 1. Small invoice: instant settlement
const t1 = payee.issueTerms({ amount: 12, currency: 'USDT', memo: 'market-scan report #1', deliveryProof: 'report-1-content' });
show('1) Pay 12 USDT for a market-scan report', await payer.pay(t1));

// 2. Large invoice: held until delivery proof
const t2 = payee.issueTerms({ amount: 240, currency: 'USDT', memo: 'full diligence pack #2', deliveryProof: 'diligence-pack-2-content' });
const held = await payer.pay(t2);
show('2) Pay 240 USDT for a diligence pack (above hold threshold)', held);

// 3. Wrong proof first: rejected
show('3) Release with WRONG delivery proof', await payer.release(held.mandateId, 'forged-content'));

// 4. Correct proof: released and settled
show('4) Release with correct delivery proof', await payer.release(held.mandateId, 'diligence-pack-2-content'));

// 5. Over the per-payment cap: denied before signing
const t3 = payee.issueTerms({ amount: 900, currency: 'USDT', memo: 'over-cap invoice', deliveryProof: 'x' });
show('5) Pay 900 USDT (exceeds 500 per-payment cap)', await payer.pay(t3));

console.log(`\nSettled receipts: ${payer.receipts.length} | Spent today: ${payer.policy.spentToday()} USDT`);
