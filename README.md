# High-Water Mark

**The highest payout follows the highest water.**

Programmable, time-bound disaster relief on the XRP Ledger — built around Japan's real flood-damage certification rules.

> **給付の最高点は、水位の最高点で決まる。**
>
> 日本の「罹災証明」の遅さを、XRPL上の仮認定 → 本認定の2段階で解く、期限付き災害支援金の概念実証（PoC）。
> 洪水の被害を衛星データ・水理モデル・写真AIで推定し、内閣府の浸水深基準で区分を決め、
> 国・県・市・海外NGOの4つの資金をそれぞれのエスクローで被災者に届ける。請求されなかった資金は期限で失効し、拠出元に自動で戻る。

XRPL Hackathon at Blockchain Kaigi 2026 — theme: *Expiring Aid for Disaster Relief* (river-flood scenario).
**Demo video (4:46):** [Watch on YouTube](https://youtu.be/QhLPNy0a-zU) · file in repo: [docs/demo.mp4](docs/demo.mp4) — recorded on real Testnet RLUSD, with one live expiry and return.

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

## Recorded run on real Testnet RLUSD

The demo video was recorded on **real Testnet RLUSD** (issuer `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`, amounts scaled to 1/25). Every step can be checked on the ledger:

| Step | Transaction | Explorer |
|---|---|---|
| Faucet: 100 RLUSD to the treasury | `Payment` | [25BC575178…](https://testnet.xrpl.org/transactions/25BC575178CF216E5C943DAF864F24C91BF064BB72E6E0B2B0F316F907939F63) |
| Layer 1: zone-score hash anchored by the oracle (Memo) | `AccountSet` | [94D7C23491…](https://testnet.xrpl.org/transactions/94D7C23491B958799566CD8FC1E8C14F0054CC983F466D5D136495052FD93D44) |
| Layer 3: prefecture program account, SignerList (donor + municipality, quorum 2) | `SignerListSet` | [DA327BEF37…](https://testnet.xrpl.org/transactions/DA327BEF3797164EDB4C261BFFE133A1F582D2004E3E787DDD1265900646AE0E) |
| Layer 3: prefecture program account, master key disabled | `AccountSet` | [C8792D7BFB…](https://testnet.xrpl.org/transactions/C8792D7BFBB62BDD93E740A606857B29DF1B6B5A3C096B0532C95106928EE9B7) |
| Layer 2: victim A, national advance escrow (1.5 RLUSD) | `EscrowCreate` | [19CA62B471…](https://testnet.xrpl.org/transactions/19CA62B471CF80638DB4C3FE94F59F913A9D0DE424DBDB0A4D7C576B178F2EBD) |
| Layer 2: victim A claims the national advance | `EscrowFinish` | [0B1018A8FE…](https://testnet.xrpl.org/transactions/0B1018A8FE425AFCFD63A8C6F0BFF6BEBDB10C2393F94B0EA9FF7E2419BA55FD) |
| Layer 2: victim A, national remaining payout after the final survey (4.5 RLUSD) | `EscrowCreate` | [CD1E6589EA…](https://testnet.xrpl.org/transactions/CD1E6589EA0A6C159F87DCA635D21D05527E8A72D310FEB1DAB7B4C421851D94) |
| Layer 2: victim A claims the remaining payout | `EscrowFinish` | [78B7D592AA…](https://testnet.xrpl.org/transactions/78B7D592AA79C0E12A8F10157213DA217A437DC8BEDA452BF07FC500234651B2) |
| Layer 2/3: victim B, prefectural advance escrow (0.27 RLUSD, multisigned) | `EscrowCreate` | [0D3224DA26…](https://testnet.xrpl.org/transactions/0D3224DA26081F7F43F7394CC7637490CAAE45A1066E84A36035289C7F56E1AA) |
| Layer 4: victim B's prefectural advance expired and returned | `EscrowCancel` | [577F421603…](https://testnet.xrpl.org/transactions/577F421603398215A804ED3669FB4B361904BBA2F33B1A385E9E3F031040004D) |
| Layer 4: victim B's city advance expired and returned | `EscrowCancel` | [F028839AAB…](https://testnet.xrpl.org/transactions/F028839AABD8D7AA495F2D4BC52185BD552C01700C557027F3140FA6FC6427B6) |
| Layer 4: victim B's NGO advance expired and returned | `EscrowCancel` | [36938FF1FD…](https://testnet.xrpl.org/transactions/36938FF1FD6BCCBD637FFFBA6EAE8DE8AFFC114DB8D92B764B8A760FD4C5E5A6) |

Victim B's prefectural advance was created at 16:49:12 UTC with `CancelAfter` 16:50:41 UTC and returned at 16:51:12 UTC — during the recording. `npm run verify-evidence` re-checks all of these hashes on Testnet.

In every new run, the last step (`npm run verify-programs`) reads each program account back from the ledger and checks its SignerList (quorum 2: donor + municipality), its disabled master key, and the SHA-256 of its rules anchored in a Memo when the account went live. See [docs/DESIGN.md §3a](docs/DESIGN.md) for what still runs off-chain and how each part is checked.

## Where to look in the code

Start with the file in **bold** for each layer. Code comments are in English; console output is in Japanese, because the flow is written for a Japanese municipality.

| Layer | Read this | Then |
|---|---|---|
| 1. Eligibility | **`src/eligibility/decide.ts`** — one claim → ADVANCE / REVIEW / REJECT | `eligibility/zones.ts` (SAR + hydraulic model + reports), `eligibility/id-bridge.ts`, `oracle/schema.ts` (flood depth → category, decided by rules not by the AI), `oracle/jury-vote.ts` (Nitzan–Paroush weighted jury), `credential.ts` (XLS-70 damage certificate), `09_eligibility.ts` (zone-score hash Memo) |
| 2. Programmable payout | **`src/rules/engine.ts`** — entitlement, advance on the lower bound | `11_advance.ts` (provisional credential → advance escrows), `13_final.ts` (final credential → remaining payout, withheld secrets, clawback), `condition.ts` (PREIMAGE-SHA-256) |
| 3. Multi-tier donors | **`src/10_programs_setup.ts`** — one multisig program account per donor, master key disabled, rules hash Memo | `multisig.ts`, `data/programs.json`, `verify-programs.ts` |
| 4. Expiry & return | **`src/keeper-lib.ts`** — `EscrowCancel` after `CancelAfter`, funds back to the creating donor | `12_keeper.ts`, `13_final.ts` (why "not paying" means "never revealing the secret") |
| Everything together | **`src/demo.ts`** | `dashboard/server.ts` (balances read straight from Testnet) |

`src/01`–`08` are the single-primitive prototypes I wrote first to learn each XRPL feature. **[docs/PROTOTYPES.md](docs/PROTOTYPES.md)** shows what each one proved and how it was integrated into the system above.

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

### With real Testnet RLUSD

```bash
npm run treasury          # creates a funding account (.treasury.json) with an RLUSD trust line, prints its address
# get 100 RLUSD for that address at https://tryrlusd.com (XRPL Testnet)
npm run dashboard:real    # terminal 1
npm run demo:real         # terminal 2 — amounts scaled to 1/25 (AMOUNT_SCALE=0.04)
```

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

**Who decides what.** The AI never decides who deserves aid. It only helps establish one measurable fact; Japan's own rules do the rest.

| Step | Question | Decided by | Code |
|---|---|---|---|
| 1. Fact | How deep is the water above the floor? | Photo AI. If one model cannot settle it, a **5-model jury**: each model's vote is weighted by its measured accuracy p, w = ln(p / (1 − p)) (Nitzan–Paroush rule). Close votes (S between 0.45 and 0.55) go to a human. | `oracle/schema.ts`, `oracle/jury-vote.ts`, `eligibility/decide.ts` |
| 2. Category | Fully destroyed, large-scale half, …? | Japan's Cabinet Office flood-depth criteria, written as code | `oracle/schema.ts` (`categoryFromDepth`) |
| 3. Amount | How much does each donor pay? | Each donor's rules, modelled on Japan's livelihood-reconstruction support payment (single households ×3/4); hash recorded on-ledger | `rules/engine.ts`, `data/programs.json` |

Any single model, however strong, can be wrong on some photo. The jury rule is a guardrail: it turns several fallible votes into one decision weighted by measured skill, so one model's mistake cannot become a payment on its own. The weights come from only 15 photos, so they are preliminary.

### The jury: a Nitzan–Paroush weighted vote

Any model, however good, can get a photo wrong. So for borderline photos we ask five models and treat each one's measured accuracy as its *skill*: a more reliable model gets a larger vote.

Each model $i$ answers the yes/no question "is the water above the floor?" with $x_i = +1$ (yes) or $x_i = -1$ (no), and has accuracy $p_i$, measured on our labelled photos. Nitzan and Paroush (1982) showed that, when the voters' errors are independent, the decision most likely to be correct is

$$
\text{above floor} \iff \sum_i w_i x_i > 0, \qquad w_i = \ln\frac{p_i}{1 - p_i}
$$

The weight is the log-odds of the model being right: a coin-flip model ($p = 0.5$) gets weight 0, and models with $p \le 0.5$ are left out.

In the code we write votes as $y_i \in \{1, 0\}$ and normalise the weights. With $x_i = 2y_i - 1$ and $\hat w_i = w_i / \sum_j w_j$, the same rule becomes

$$
S = \sum_i \hat w_i \, y_i > 0.5
$$

so $S$ is the share of the jury's total skill that says "above floor". Instead of a hard cut at 0.5 we add a **review band**: $S > 0.55$ → above floor, $S < 0.45$ → below floor, $0.45 \le S \le 0.55$ → a human decides.

| Model | Correct (of 15) | $p$ | $w = \ln\frac{p}{1-p}$ | $\hat w$ |
|---|---|---|---|---|
| Gemini 3.8 Flash | 14 | 0.933 | 2.639 | 0.298 |
| Gemini 3.6 Flash | 11 | 0.733 | 1.012 | 0.114 |
| Gemini 3.5 Flash-Lite | 13 | 0.867 | 1.872 | 0.211 |
| Gemma 4 31B | 10 | 0.667 | 0.693 | 0.078 |
| Claude Sonnet 5.5 | 14 | 0.933 | 2.639 | 0.298 |

Example (case I in the demo): votes $y = (1, 1, 0, 1, 1)$ give $S = 1 - 0.211 = 0.789 > 0.55$, so the photo counts as above floor and an advance is allowed. In case H the votes give $S = 0.491$, inside the band, so a human decides. Weights: `data/jury-weights.json`; code: `src/oracle/jury-vote.ts`.

The rule is optimal only if errors are independent. Ours were not: Gemini 3.6 Flash and Gemma 4 were wrong together on 26.7% of photos versus 8.9% expected. That is why the observed accuracy (93.3%) is below the theoretical 97.9%, and why we mix vendors and keep the review band.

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
  01_ … 08_*.ts           prototypes: one XRPL primitive each (see docs/PROTOTYPES.md)
  09_ … 13_*.ts           the integrated flow: eligibility, programs, advance, keeper, final
  verify-*.ts             re-check program accounts and recorded transactions on Testnet
data/
  programs.json           donor programs and their conditions
  area.json reports.json residents.json survey.json   synthetic data (fictional city)
  jury-weights.json       jury weights computed from our evaluation
docs/DESIGN.md            assumptions, off-chain parts, threat model, production requirements
docs/PROTOTYPES.md        how the prototypes were integrated
docs/evidence.json        transactions of the recorded real-RLUSD run
```

## Honest notes

- **Real Testnet RLUSD or mock RLUSD.** The demo video runs on **real Testnet RLUSD** (issuer `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`, which enables `AllowTrustLineLocking`, so XLS-85 token escrow works). Because the RLUSD faucet gives 100 RLUSD per day, every amount is scaled to 1/25 in that mode (pools: 40 / 24 / 12 / 8 RLUSD). The Docker image uses a mock token with the same currency code from our own issuer, so judges can run it without any manual faucet step; `RLUSD_MODE=real` switches to real RLUSD.
- **Prototypes first.** The single-primitive prototypes (`src/01`–`08`) were written before the coding sessions to learn XRPL; [docs/PROTOTYPES.md](docs/PROTOTYPES.md) shows how they were integrated.
- **All identities, places and damage data are synthetic.** The city 「かわべ市」 does not exist.
- The hydraulic model is deliberately simple; flood photos used for evaluation are not included in this repository (copyright).
- See [`docs/DESIGN.md`](docs/DESIGN.md) for the threat model and what a real deployment would require.
