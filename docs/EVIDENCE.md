# MandatePay — Evidence

Every row below is reproducible. Local rows come from `node scripts/demo.js`
(run 2026-11-29 against the current code); the testnet row is a real,
independently checkable on-chain deployment. Mock-gateway "tx hashes" are
simulated values generated per run (mandate IDs are random), so they are
marked N/A rather than quoted — nothing in the local rows is a chain
transaction, and we do not present them as one.

## Demo / test cases

| Case | Environment | Amount / currency | Expected | Actual | txHash / paymentId | Verification output |
|---|---|---|---|---|---|---|
| Instant settlement of a small invoice (market-scan report) | Local, mock HSP Gateway | 12 USDT | ALLOW → settles immediately, receipt issued | SETTLED, receipt issued | N/A — mock gateway (simulated) | Demo step 1: `SETTLED \| decision=ALLOW \| within caps, budget, allowlist, chain and TTL` |
| Large invoice held for delivery proof (diligence pack) | Local, mock HSP Gateway | 240 USDT | HOLD (above 100 USDT hold threshold); budget reserved before any funds move | HELD_PENDING_DELIVERY_PROOF; 240 USDT reserved | N/A — mock gateway (simulated) | Demo step 2: `HELD_PENDING_DELIVERY_PROOF \| decision=HOLD`; step 8b confirms the reservation counts against the budget |
| Release with a WRONG delivery proof | Local, mock HSP Gateway | 240 USDT (held) | Rejected; no state change, no funds move, mandate stays held | RELEASE_REJECTED; the same mandate then released normally in the next step, proving state was unchanged | N/A — mock gateway (simulated) | Demo step 3: `RELEASE_REJECTED \| delivery proof does not match the commitment bound to this mandate` |
| Release with the correct delivery proof | Local, mock HSP Gateway | 240 USDT (held) | Proof verified against the commitment bound to this mandate → settles | SETTLED_AFTER_PROOF, receipt issued | N/A — mock gateway (simulated) | Demo step 4: `SETTLED_AFTER_PROOF \| decision=HOLD \| delivery proof verified against the commitment bound to this mandate` |
| Invoice above the per-payment cap | Local, mock HSP Gateway | 900 USDT (cap 500) | DENY before signing; no signature, no reservation | DENIED | N/A — never submitted | Demo step 5: `DENIED \| decision=DENY \| amount 900 exceeds per-payment cap 500` |
| Double release of an already-settled mandate | Local, mock HSP Gateway | 240 USDT (settled) | Rejected — a mandate settles exactly once | Rejected with error | N/A — never submitted | Demo step 6: `REJECTED \| no held mandate … (already settled, cancelled, or unknown)` |
| Replay of one signed mandate at the gateway | Local, mock HSP Gateway | 5 USDT | First submission settles; identical resubmission rejected, no duplicate receipt | Second submission rejected with error | N/A — mock gateway (simulated) | Demo step 7: `REJECTED \| gateway: mandate already settled (replay rejected)` |
| Escrow hold counts against the daily budget before settlement | Local, mock HSP Gateway | Budget 300 USDT; 240 USDT held, then 120 USDT attempted | Second payment DENIED because committed = settled 0 + reserved 240, and 240 + 120 > 300 | DENIED with the committed/reserved breakdown in the reason | N/A — never submitted | Demo step 8b: `DENIED \| daily budget exceeded: committed 240 (settled 0 + reserved 240) + 120 > 300` |
| Cancelling a hold frees the budget reservation | Local, mock HSP Gateway | 240 USDT held → cancelled; then 120 USDT | Cancel frees the reservation; the 120 USDT payment then proceeds to HOLD | CANCELLED, then HELD_PENDING_DELIVERY_PROOF | N/A — mock gateway (simulated) | Demo steps 8c/8d: `CANCELLED \| … budget reservation freed, no funds had moved`, then `HELD_PENDING_DELIVERY_PROOF` |
| Final accounting of the main scenario | Local, mock HSP Gateway | 12 + 240 USDT settled | 2 receipts; settled 252, reserved 0, committed 252 | Matches | N/A — mock gateway (simulated) | Demo summary: `Settled receipts: 2 \| Settled today: 252 USDT \| Reserved: 0 USDT \| Committed: 252 USDT` |

## On-chain deployment

| Case | Environment | Amount / currency | Expected | Actual | txHash / paymentId | Verification output |
|---|---|---|---|---|---|---|
| Deploy `MandateRegistry` escrow/registry contract | HashKey Chain **testnet** (chain ID 133), RPC `https://testnet.hsk.xyz` | n/a (contract deployment, testnet gas only) | Contract deployed and recorded | Deployed at **0x2f35fCc9e1e77F7278E24d699F7ca1C87ab28A75** by deployer 0x8809f49bF70E4C6892c1aD4719e1c01D4F6e546C | Deploy tx **0x71e1589b695b77a3541c4210c7eec188627e7008bc95d2ce592b319fa6cd119e** | `deploy/deployment.json` in this repo; checkable on the testnet explorer: https://testnet-explorer.hskchain.net/address/0x2f35fCc9e1e77F7278E24d699F7ca1C87ab28A75 |

## What is NOT evidenced yet (honest gaps)

- **No live HSP settlement exists.** Real HSP access is pending organizer
  action (QA allowlist / sandbox provisioning); the HSP adapter in this
  repo is a mock. See README → Integration Status.
- **No mainnet deployment.** Mainnet (chain ID 177) deployment happens
  only before the organizer's required deadline, per the statement in
  README → Deployment.
- The local demo's signer is an HMAC stand-in and its delivery proof is a
  bound hash commitment over a bearer secret — see README → Security &
  Limitations for the production replacements.
