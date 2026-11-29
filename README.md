# MandatePay — Policy-Guarded A2A Settlement Agent

**HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement (HSP)**
Team account: DoraHacks `rossini193` · Deadline: **2026-12-03 13:00 KST (12:00 CST)**

## Concept (one line)

An autonomous payment agent that settles agent-to-agent invoices through the
HashKey Settlement Platform (HSP) — but never pays blindly: every Payment
Mandate is checked against a human-set spending policy (per-payment cap, daily
budget, counterparty allowlist, expiry) and can be held in escrow-style
conditional release until the payee agent proves delivery.

## Why this wins

- **Directly on-brief**: implements the exact flow the track describes —
  payee terms → Payment Mandate → wallet signature → HSP Gateway verification
  → on-chain settlement.
- **HSP is x402-compatible** and built for agent payment authorization
  (Mandates); we have production experience with x402 payment flows and
  escrow-style agent job settlement (Frantic / NEAR Agent Market / Synmerco),
  so the policy + conditional-release layer is a credible differentiator, not
  a slide.
- **Auditable by design**: every settlement emits a receipt that turns the
  on-chain tx hash into a verifiable financial credential (mandate hash,
  policy decision trace, delivery proof) — the compliance story HSP itself
  advertises.

## Architecture

```
Payee Agent ──payment terms──▶ Payer Agent
                                  │
                                  ├─ Policy Engine ── allow / deny / hold
                                  │    (caps, budgets, allowlist, expiry)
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
| `src/policy.js` | Spending-policy engine: caps, rolling daily budget, counterparty allowlist, mandate expiry. Returns allow / deny / hold with a reason trace. |
| `src/mandate.js` | Payment Mandate model: terms → canonical mandate object, EIP-712-style typed-data payload + digest (signer interface pluggable). |
| `src/hspClient.js` | HSP Gateway client interface with a mock adapter (default) and an HTTP adapter stub for the real Gateway once API access is confirmed. |
| `src/agent.js` | Payer/payee agent pair and the end-to-end settlement flow, incl. escrow-style hold → delivery-proof → release. |
| `contracts/MandateRegistry.sol` | Minimal on-chain registry skeleton: anchors mandate hashes + policy snapshots on HSK Chain (testnet chain ID 133 first). |
| `scripts/demo.js` | Runnable end-to-end demo against the mock gateway: `node scripts/demo.js`. |

## Networks

- **HSK Chain Testnet** — chain ID **133**, RPC `https://testnet.hsk.xyz`,
  explorer `https://testnet.hashkeyscan.io`, free faucet (tHSK). All
  development and the demo deployment target testnet.
- **HSK Chain Mainnet** — chain ID **177**. ⚠️ Official rules: *teams selected
  for the demo must deploy contracts to mainnet, and winning teams must deploy
  on mainnet to claim a prize.* Mainnet deployment needs real HSK for gas →
  **blocked pending Li's decision** (see Status). Everything else is built so
  the mainnet step is a config flip (`HSK_NETWORK=mainnet`) if approved.

## Official rules snapshot (from dorahacks.io/hackathon/hskchainseoul/detail)

- Two tracks, 6,000 USDT each: 1st 3,000 / 2nd 2,000 / 3rd 1,000 USDT.
  Prizes distributed within 14 working days after the Dec 6 announcement.
- Registration + submission deadline **Dec 3, 2026, 13:00 KST**. Late
  submissions rejected.
- Entries must be original and built/rebuilt during the hackathon; provide a
  **demo video** and a **Git link**. Using officially recommended
  products/frameworks earns bonus points; payment track must use HSP.
- Demo Day Dec 5 in Seoul. **Non-Korea-based teams selected for the demo may
  present online**; in-person pitchers get *priority* for demo selection, but
  attendance is **not** required to enter or win. Online presenters must show
  up at their assigned slot (announced Dec 4).
- Judging: panel review of completeness, technical maturity, innovation
  (no published numeric rubric).

## Build plan

1. ✅ Skeleton + policy/mandate core + mock-gateway demo (this commit).
2. ⏳ Confirm real HSP API surface (manual lives at HashFans; API access
   details TBC) → wire `hspClient` HTTP adapter; fall back to documented
   x402 flow if Gateway access is gated.
3. ⏳ HSK testnet wallet + faucet; deploy `MandateRegistry` to testnet (133);
   point demo at the real testnet tx.
4. ⏳ Payer/payee demo scenario: research-agent pays data-agent per report,
   one payment held until delivery proof, one denied by policy (over cap) —
   this is the demo-video script.
5. ⏳ Demo video (≤3 min), DoraHacks BUIDL submission with Git link + video.
6. 🔒 If selected for demo / if winning: mainnet deployment — **needs Li's
   go-ahead (real gas money)**.

## Status (2026-11-29)

- Rules recon: ✅ done (above).
- Track choice: ✅ Track 2 (Agent Payments & A2A Settlement).
- Code skeleton + runnable mock demo: ✅ done.
- DoraHacks registration: ⏳ needs the logged-in browser session for account
  `rossini193` (no stored credentials on this machine; registration is a
  website sign-in action).
- HSP API access details: ⏳ to confirm via HashFans manual / organizers.
- Mainnet deployment: 🔒 blocked by design (red line) until Li decides.
