# MandatePay — Policy-Guarded A2A Settlement Agent

**HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement (HSP)**
Team account: DoraHacks `rossini193` · Submission deadline: **2026-12-03 13:00 KST (12:00 CST)**

> MandatePay is a policy-controlled payment agent that turns human spending limits into auditable agent-to-agent payment decisions, with conditional escrow for higher-value transactions.

An autonomous payment agent settles agent-to-agent invoices through the
HashKey Settlement Platform (HSP) — but never pays blindly: every Payment
Mandate is checked against a human-set spending policy (per-payment cap,
daily budget, counterparty allowlist, chain, expiry) before signing, and
larger payments are held in escrow-style conditional release until the
payee agent proves delivery. Every decision — allow, hold, deny, release,
cancel — leaves an auditable trace.

## Quickstart

60-second local demo (Node.js ≥ 20, no dependencies, no network, no funds):

```bash
node scripts/demo.js
```

That is the whole setup: clone, run, watch a research agent pay a data
agent — 12 USDT settles instantly, 240 USDT is held and released only
against the correct delivery proof, a wrong proof is rejected, a 900 USDT
invoice is denied by policy, and the audit guard checks (double release,
gateway replay, budget reservation) run at the end. Expected final line:

```
Settled receipts: 2 | Settled today: 252 USDT | Reserved: 0 USDT | Committed: 252 USDT
```

Optional environment variables (defaults are the safe local ones) are
documented in [`.env.example`](.env.example): `MANDATEPAY_GATEWAY_MODE=mock`
is the only wired gateway mode today.

## Architecture

```
Payee Agent ──payment terms──▶ Payer Agent
                                  │
                                  ├─ Policy Engine ── allow / deny / hold
                                  │    (caps, budgets, allowlist, chain, expiry;
                                  │     budget reserved BEFORE execution)
                                  ├─ Mandate Builder ── EIP-712 Payment Mandate
                                  │    (terms hash, nonce, policy snapshot)
                                  ├─ Wallet Signer ── agent wallet signature
                                  └─ HSP Gateway Client ──▶ HSP Gateway
                                                                │ verify
                                                                ▼
                                                     HSK Chain settlement
                                                                │
                                  Receipt Service ◀── tx hash + proof
                                  (auditable credential, escrow release)
```

Components (this repo):

| Path | What |
|---|---|
| `src/policy.js` | Spending-policy engine. Binds currency, chain, payee allowlist, per-payment cap, daily budget and mandate TTL. Budget is enforced against settled + **reserved** amounts; the budget day is the UTC calendar day (resets 00:00 UTC). |
| `src/mandate.js` | Payment Mandate model: terms → canonical mandate object, EIP-712-style typed-data payload + digest. All amounts are BigInt smallest units (6 decimals) — floats are rejected at the boundary. |
| `src/hspClient.js` | HSP Gateway client with a mock adapter (default, replay-protected) and an HTTP adapter stub for the real Gateway once API access is confirmed. |
| `src/agent.js` | Payer/payee agent pair and the end-to-end settlement flow: ALLOW → settle, HOLD → delivery-proof → release, DENY → reason, plus payer-side cancel. The mandate state machine and roles are documented at the top of the file. |
| `contracts/MandateRegistry.sol` | On-chain anchor: records mandate hashes + policy snapshots on HSK Chain so any third party can audit *which policy* authorised a payment. Already deployed on testnet (see Deployment). |
| `scripts/demo.js` | Runnable end-to-end demo against the mock gateway: `node scripts/demo.js`. |
| `docs/EVIDENCE.md` | Case-by-case evidence table for the demo and the testnet deployment. |

Why this fits the track:

- **Directly on-brief**: implements the exact flow the track describes —
  payee terms → Payment Mandate → wallet signature → HSP Gateway verification
  → on-chain settlement.
- **HSP is x402-compatible** and built for agent payment authorization
  (Mandates); the policy + conditional-release layer on top is the
  differentiator: it answers "the agent *may* pay — but *should* it, and
  can a human prove afterwards why it did?"
- **Auditable by design**: every settlement produces a MandatePay audit
  receipt (mandate hash, policy decision trace, delivery-proof outcome)
  alongside the settlement proof.

## Integration Status

The policy engine, conditional escrow workflow and budget accounting currently run end to end in a local demonstration. The HSP adapter is mocked; live HashKey Settlement Platform integration and protocol-level receipt verification have not yet been validated. An x402-compatible integration path is planned as an alternative transport, but it is not a substitute for the hackathon's HSP requirement and has not been verified against the live gateway.

Concretely: real HSP access is pending organizer action (QA-environment
allowlisting / hosted-sandbox provisioning — questions posted to the
organizers on DoraHacks). The moment credentials exist, `HttpHspGateway`
in `src/hspClient.js` is the single place to wire them; the rest of the
flow (policy, mandate, signing, escrow, receipts) does not change.

Two distinctions we keep explicit everywhere:

- **Conditional escrow is MandatePay's own application-level contract**
  (`contracts/MandateRegistry.sol` and the HOLD flow in `src/agent.js`).
  It is **not** an HSP-native feature, and we do not claim HSP provides it.
- **MandatePay audit receipts are not official HSP Receipts.** Our
  receipts record the policy decision and proof outcome; an HSP Receipt
  is the protocol-level settlement credential issued via the HSP Gateway.
  Until live integration is validated, no document from this project
  presents the former as the latter.

## Deployment

The escrow contract is deployed on HashKey Chain testnet (chain ID 133) at 0x2f35fCc9e1e77F7278E24d699F7ca1C87ab28A75, with reproducible transaction evidence linked in the repository. Mainnet deployment is not yet completed; we are preparing a deployment on chain ID 177 before the organizer's required deadline.

- Contract: `MandateRegistry` · Deploy tx:
  `0x71e1589b695b77a3541c4210c7eec188627e7008bc95d2ce592b319fa6cd119e`
- Explorer: https://testnet-explorer.hskchain.net/address/0x2f35fCc9e1e77F7278E24d699F7ca1C87ab28A75
- Full record: [`deploy/deployment.json`](deploy/deployment.json);
  case table: [`docs/EVIDENCE.md`](docs/EVIDENCE.md).
- Networks: HSK Chain Testnet — chain ID **133**, RPC
  `https://testnet.hsk.xyz`. HSK Chain Mainnet — chain ID **177**
  (deployment pending, see the statement above; it requires real HSK
  for gas and is a deliberate, separate step).

## Security & Limitations

What is enforced in code today (and exercised by the demo):

- **Integer money only.** All amounts are BigInt smallest units; the
  mandate builder and policy engine throw on float/number amounts.
- **Policy binds the payment.** Currency, chain ID, payee allowlist,
  per-payment cap, daily budget and mandate TTL are all checked before
  signing; a mismatch on any of them is a DENY.
- **Budget reserved before execution.** ALLOW/HOLD mandates reserve
  budget atomically at decision time; escrow-held amounts count against
  the daily budget while held; reservations convert to settled on
  settlement and are freed on cancel or execution failure.
- **Settle exactly once.** Unique mandate ID + nonce per mandate; the
  gateway rejects replays; the payer rejects duplicate receipts and any
  second release/cancel of a terminal mandate.
- **Bound delivery proof.** Release requires a proof matching
  `sha256(mandateId : payee : sha256(proof))`, so a proof from one order
  cannot release another. A wrong proof changes no state and moves no
  funds (the mandate stays held and can still be released correctly).

Known limitations (stated, not hidden):

- **Bearer-secret proof.** The delivery proof content is a bearer secret
  in this demo: whoever learns it can present it. Production must replace
  it with a payee-signed delivery attestation (EIP-712) verified against
  the payee's key, ideally bound to a content hash of the deliverable.
- **HMAC demo signer.** The demo signs mandates with an HMAC stand-in,
  not a wallet. The typed-data payload (`toTypedData`) is shaped for a
  real ethers/viem `signTypedData` signer, but that signer is not wired
  until HSP access exists.
- **Off-chain hold accounting.** In the local demo a HOLD never transfers
  funds, so cancelling a hold is a full refund by construction. A live
  escrow must implement the same state machine on-chain (lock → release
  or refund on timeout/cancel) in `MandateRegistry.sol`; the contract
  currently anchors mandate/policy hashes and links settlement txs, and
  does not yet custody funds.
- **Policy enforcement is agent-side.** A compromised payer agent could
  bypass its own policy engine; production should co-sign or verify the
  policy hash at the gateway/contract layer. The on-chain policy-hash
  anchor exists precisely to make such bypasses detectable after the fact.
- **In-memory state.** Budget ledgers and held mandates live in process
  memory in the demo; a production deployment needs persistent storage
  with the same reservation semantics.

## Demo

- **Live local demo**: `node scripts/demo.js` (see Quickstart) — the
  scenario is: a research agent (payer) hires a data agent (payee);
  12 USDT settles instantly, 240 USDT is held until delivery proof,
  a wrong proof is rejected, the correct proof releases it, and a
  900 USDT over-cap invoice is denied — followed by the guard checks.
- **Demo video**: to be recorded from this exact script (≤ 3 min) and
  linked here before submission.
- **Evidence**: [`docs/EVIDENCE.md`](docs/EVIDENCE.md) lists every case
  with expected vs actual outcomes and the testnet deployment proof.

## Hackathon rules snapshot (from dorahacks.io/hackathon/hskchainseoul/detail)

- Two tracks, 6,000 USDT each: 1st 3,000 / 2nd 2,000 / 3rd 1,000 USDT.
  Prizes distributed within 14 working days after the Dec 6 announcement.
- Registration + submission deadline **Dec 3, 2026, 13:00 KST**. Late
  submissions rejected.
- Entries must be original and built/rebuilt during the hackathon; provide
  a **demo video** and a **Git link**. The payment track must use HSP.
- Demo Day Dec 5 in Seoul. Non-Korea-based teams selected for the demo
  may present online; attendance is not required to enter or win.
- Judging: panel review of completeness, technical maturity, innovation
  (no published numeric rubric).
- Official rule affecting deployment: teams selected for the demo must
  deploy contracts to mainnet, and winning teams must deploy on mainnet
  to claim a prize — see the Deployment statement above for our status.

## Status (2026-11-29)

- Rules recon, track choice (Track 2): ✅ done.
- Code: policy/mandate core, mock-gateway demo, audit hardening
  (integer amounts, budget reservation, replay/double-release guards,
  bound delivery proof, cancel path): ✅ done, demo green.
- DoraHacks registration: ✅ done (account `rossini193`).
- Testnet deployment of `MandateRegistry` (chain 133): ✅ done — see
  Deployment.
- Real HSP integration: ⏳ pending organizer allowlist / sandbox
  provisioning; adapter stays an honestly-labelled mock until then.
- Demo video + BUIDL submission: ⏳ next (internal target Dec 2, 18:00 CST).
- Mainnet deployment: ⏳ prepared, executed only before the organizer's
  required deadline (see Deployment).
