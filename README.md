# High-Water Mark

**The highest payout follows the highest water.**

Programmable, time-bound disaster relief on the XRP Ledger — built around Japan's real flood-damage certification rules.

> **給付の最高点は、水位の最高点で決まる。**
>
> 日本の「罹災証明」の遅さを、XRPL上の仮認定 → 本認定の2段階で解く、期限付き災害支援金の概念実証（PoC）。
> 洪水の被害を衛星データ・水理モデル・写真AIで推定し、内閣府の浸水深基準で区分を決め、
> 国・県・市・海外NGOの4つの資金をそれぞれのエスクローで被災者に届ける。請求されなかった資金は期限で失効し、拠出元に自動で戻る。

XRPL Hackathon at Blockchain Kaigi 2026 — theme: *Expiring Aid for Disaster Relief* (river-flood scenario).

---

## Why "High-Water Mark"

After a flood, the line the water leaves on a wall — the high-water mark — is what Japan's damage assessment actually measures: how far above the floor the water rose decides whether a house is half-destroyed or fully destroyed. Our oracle reads that line (from satellite data, a hydraulic model and photos), and the rule engine turns it into money. The higher the mark, the higher the payout — and nobody can move that payout anywhere except to the victim or back to the donor.

## The one-sentence answer

**Each donor's RLUSD is locked on-ledger in its own Escrow whose recipient, amount and `CancelAfter` deadline cannot be changed by anyone — including the operator — so the money either reaches the verified victim or, if unclaimed, is returned by the ledger itself to the exact donor who funded it.**

A database can record *who should* be paid. It cannot stop its own administrator from redirecting, pooling or sitting on the funds. Here those guarantees come from the protocol, not from us.

## How the four required layers map to XRPL

| Layer | What we built | XRPL primitive doing the work |
|---|---|---|
| **1. Eligibility** | Damage oracle (SAR + DEM/hydraulic model + geotagged photo reports) → per-zone score; mock digital-ID bridge; photo judged by a vision model; borderline photos sent to a **5-model weighted jury**. Result is issued as a *provisional* damage certificate. | **Credentials (XLS-70)** — `CredentialCreate` / `CredentialAccept` / `CredentialDelete` by the municipality. One credential per (victim, issuer, disaster) → duplicate claims are rejected by the ledger (`tecDUPLICATE`). Zone-score hash anchored with a **Memo**. |
| **2. Programmable payout** | Rule engine: damage category (Cabinet Office flood-depth criteria), single-household factor, repeat-victim bonus, per-household cap, confidence-based advance ratio (50% / 30% / 0%). | **Token Escrow (XLS-85)** with a **PREIMAGE-SHA-256 condition**: funds are released only when the municipality reveals the secret after verifying the claim. Anyone (e.g. a proxy for an elderly victim) can submit `EscrowFinish`, but the money can only go to the fixed `Destination`. |
| **3. Multi-tier donor flows** | Four programs — national, prefectural, city, international NGO — each with its own eligibility, amounts, advance cap and household cap. | One **multisig program account per donor** (`SignerListSet`, quorum 2 = donor + municipality, **master key disabled**). Every escrow's `Account` *is* the donor program, so funds never mix and each tier is traceable to the same beneficiary. |
| **4. Expiry & return** | Advance escrows expire if unclaimed; downgraded claims are never released; a keeper returns expired funds. | `CancelAfter` + `EscrowCancel`: after the deadline nobody can finish the escrow, and **any** account can cancel it — the funds always go back to the escrow's creator (the donor program). |

## Two-stage certification (our scenario)

```
Flood ─▶ oracle + ID check ─▶ PROVISIONAL credential ─▶ advance (minutes, 0–50%)
                                       │
                                       └▶ field survey (weeks) ─▶ FINAL credential ─▶ remaining payout
                                                                         └▶ unclaimed / downgraded ─▶ expires ─▶ returned to each donor
```

- Advance = `min(confidence ratio, donor cap) × amount(lower-bound category)` — computed on the **lower bound** of the estimate, so the advance does not overpay even if the final survey downgrades the house by one category.
- All four donors read **the same on-chain credential**: one survey by the municipality, no triple inspection by state/prefecture/city, no PII on-chain (only addresses, category and a record hash).

## Quick start

### Docker (no API keys needed)

```bash
docker build -t high-water-mark .
docker run --rm -p 8080:8080 high-water-mark
```

Open **http://localhost:8080** while it runs. The container starts the dashboard and then executes the whole scenario on **XRPL Testnet** (new faucet accounts each time, ~10 minutes, mostly faucet/ledger waits). `docker run --rm -p 8080:8080 high-water-mark dashboard` starts only the dashboard.

### Local

```bash
npm install
npm run dashboard        # terminal 1 → http://localhost:8080
npm run demo             # terminal 2 → full scenario (DEMO_EXPIRY_SEC=90 by default)
```

Requires Node.js 20+. The demo uses pre-computed AI judgements and jury votes (`data/jury-weights.json`), so it runs without any API key.

## What the demo shows

| Claim | Situation | Result |
|---|---|---|
| A | Genuine victim, SAR + hydraulic model + photo agree | **50% advance** (large-scale half-destroyed basis) → final survey: fully destroyed → remaining paid by 4 donors |
| B | SAR missed the zone (dense housing), 2 of 3 sources agree | **30% advance** → final survey: below-floor only → advance **never released, expires and returns** to 3 donors |
| C | Hillside resident sends someone else's flood photo | **Rejected** — no flood evidence in their zone |
| D | Claims with another person's address | **Rejected** — ID bridge mismatch |
| E | Asks for payment to an unregistered wallet | **Rejected** |
| F | 5-storey RC building | **Review** — outside the simplified flood-depth rule |
| G | Photo of an undamaged house | **Review** — possible fraud |
| H | Borderline photo, jury split (S = 0.491) | **Review** — weighted vote within 0.45–0.55 |
| I | Borderline photo, jury says above-floor (S = 0.789) | **50% advance** |

Victim A is a three-person household that already holds a final credential from a past disaster, so the repeat-victim bonus applies (city +20% → capped at 35; NGO +10%). Victim B is single-person (×0.75 for national/prefectural programs).

## Damage oracle & AI evaluation (preliminary, 15 photos)

- The model only reports **measurements** (depth above floor, range, confidence, reference objects). The **category is decided by code** following the Cabinet Office flood-depth criteria (≥180 cm fully destroyed, 100–180 large-scale half, 50–100 medium-scale half, <50 half, below-floor partial).
- Single model (Gemini 3.8 Flash): category match 80%, advance-overpayment-safe 93%, non-flood photos detected 4/4.
- **5-model jury** (Gemini 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite, Gemma 4 31B, Claude Sonnet 5.5) with Nitzan–Paroush log-odds weights: 13/15 decided correctly, 2/15 sent to human review, **0 automatic errors**.
- Independence assumption gives 97.9% theoretical accuracy vs 93.3% observed; same-family models make **correlated errors** (e.g. 3.6 Flash × Gemma both wrong 26.7% vs 8.9% expected), which is why we mix vendors and keep a review band. Details: [`docs/DESIGN.md`](docs/DESIGN.md).

## Repository layout

```
src/
  demo.ts                 full scenario (used by Docker)
  dashboard/              donor & admin dashboard (server.ts + index.html)
  eligibility/            zone scoring, mock ID bridge, decision logic
  oracle/                 photo judgement (Gemini / Claude), evaluation, 5-model jury
  rules/                  multi-tier donor rule engine, household context
  credential.ts           damage certificates (XRPL Credentials)
  multisig.ts             multisigned submission
  condition.ts            PREIMAGE-SHA-256 crypto-conditions
  keeper-lib.ts           expiry & return
  01_ … 13_*.ts           step-by-step scripts (each layer can be run alone)
data/
  programs.json           donor programs and their conditions
  area.json reports.json residents.json survey.json   synthetic data (fictional city)
  jury-weights.json       jury weights computed from our evaluation
docs/DESIGN.md            assumptions, threat model, production requirements
```

## Honest notes

- **Mock RLUSD.** Testnet RLUSD's issuer does not enable `AllowTrustLineLocking`, so token escrow is impossible with it today. We issue a token with the same currency code from our own issuer; switching is a one-line change in `src/token.ts`.
- **All identities, places and damage data are synthetic.** The city 「かわべ市」 does not exist.
- The hydraulic model is deliberately simple; flood photos used for evaluation are not included in this repository (copyright).
- See [`docs/DESIGN.md`](docs/DESIGN.md) for the threat model and what a real deployment would require.
