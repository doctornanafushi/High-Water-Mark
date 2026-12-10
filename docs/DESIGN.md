# High-Water Mark — Assumptions, Threat Model and Production Requirements

## 1. Problem framing

Japan's disaster cash support (被災者生活再建支援金) requires a damage certificate (罹災証明書) issued by the municipality after an on-site damage assessment. In large disasters this takes weeks to months, and the application then travels municipality → prefecture → support fund. During that time victims who need cash now receive nothing; this is the "verification so heavy that nothing is paid" failure mode in the challenge brief.

High-Water Mark splits the process in two:

| Stage | Basis | Payment |
|---|---|---|
| **Provisional** (minutes) | Damage oracle + mock digital ID + photo AI / jury | Advance of 0–50 %, computed on the **lower bound** of the estimated category |
| **Final** (after field survey) | Municipality's on-site survey | Remaining amount = final entitlement − already paid; unclaimed or no-longer-justified advances expire and return |

## 2. Assumptions

1. **The municipality is the sole issuer of damage certificates** (as in Japanese law). Donors trust its XRPL account and verify its credentials on-chain.
2. **Flood-depth criteria** (Cabinet Office operational guideline, wooden / prefab detached houses of 1–2 storeys, no external force): ≥1.8 m above floor → fully destroyed; 1.0–1.8 m → large-scale half; 0.5–1.0 m → medium-scale half; <0.5 m → half; below floor → partial. Houses outside this scope (e.g. RC, 5 storeys) and houses hit by debris/currents go straight to field survey.
3. **Indoor floor ≈ top of foundation ≈ 50 cm above ground.** Used to convert ground-level flood depth to above-floor depth.
4. **Mock digital ID** stands in for My Number–based identity: the registry links an ID, a registered address, a zone and a registered payout wallet. Only hashes leave the registry.
5. **Synthetic data only**: city, residents, SAR fractions, river gauge, reports and survey results are fictional. Amounts are in mock RLUSD (1 RLUSD ≈ ¥10,000 for illustration).
6. **RLUSD**: the Testnet RLUSD issuer (`rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`, after the 25 Nov 2026 Testnet reset) enables `AllowTrustLineLocking`, which XLS-85 token escrow requires, so the demo settles in real Testnet RLUSD. The faucet allows 100 RLUSD per day, so amounts are scaled to 1/25 in that mode. The Docker image uses a same-code mock token from our own issuer so it runs without manual steps.
7. **Victim wallets**: the PoC holds victims' keys to sign `CredentialAccept`. In production victims (or a guardian) hold their own keys; see §5.

## 3. Why this needs XRPL (and not a database)

| Guarantee | Mechanism | What a database cannot give |
|---|---|---|
| Funds can only go to the verified victim | Escrow `Destination` fixed at creation | An admin can edit a payee row |
| Unclaimed funds return to *the donor who funded them* | `CancelAfter` + `EscrowCancel` (anyone can trigger, funds go to escrow creator) | Pooled balances; returns depend on the operator's goodwill |
| No single party can move a donor's money | Multisig program account, master key disabled | DB superuser |
| Each donor tier traceable to the same beneficiary | Escrow `Account` = donor program; public ledger | Internal ledger nobody outside can audit |
| One certificate per victim per disaster; every donor reads the same one | Credentials (XLS-70): unique (subject, issuer, type); `tecDUPLICATE` | Each agency keeps its own copy → contradictions, triple inspections |
| Oracle output cannot be silently changed later | Zone-score SHA-256 anchored in a Memo | Mutable rows |

## 3a. What still runs off-chain, and how each part is checked

Everything that moves money is enforced by the ledger. What remains off-chain is either a *judgement* (who is a victim, how badly) or a *trigger* that anyone could run. Each one leaves something on the ledger that can be checked later.

| Off-chain part | What it decides | What it **cannot** do | How it is checked on-ledger |
|---|---|---|---|
| Damage oracle (SAR + hydraulic model + reports) | Per-zone damage score | Pay anyone | SHA-256 of the zone scores in an `AccountSet` Memo (`oracle/zone-scores/v1`); anyone can recompute it from the published data |
| Photo AI + 5-model jury | Borderline photos → advance / human review | Raise a payout above the lower-bound category; decide a final payout | Only a *provisional* credential follows; the final amount needs the field survey (`HON` credential) |
| Rule engine (`data/programs.json`) | Amount per category, household cap, advance ratio | Change a donor's rules after the account went live | SHA-256 of each program's rules in the Memo of the transaction that disabled its master key (`rules/program/v1`). `npm run verify-programs` recomputes it, and also checks the SignerList (quorum 2: donor + municipality) and the disabled master key |
| Municipality (holds escrow secrets) | When to release a verified claim | Send funds anywhere but the fixed `Destination`; release after `CancelAfter`; act without the donor's signature on the program account | `Condition` / `Destination` / `CancelAfter` are fixed in each `EscrowCreate`; every program-account transaction needs 2 signatures |
| Keeper | When to submit `EscrowCancel` | Choose where the money goes | `EscrowCancel` always returns funds to the escrow owner; anyone can submit it, so a missing keeper only delays the return |

## 4. Threat model

| # | Threat | Mitigation in the PoC | Residual risk / production need |
|---|---|---|---|
| T1 | **Resident outside the flood (or near it) claims** | Address must be in a zone where SAR or the hydraulic model shows flooding (claim C rejected); advance on lower-bound category; final survey for everyone | A dry house inside a flooded zone can still pass provisional checks with a borrowed photo → capped advance, field survey, legal recovery |
| T2 | **Someone else's address / identity** | ID bridge: ID ↔ registered address ↔ registered wallet (claims D, E rejected) | Depends on the real ID system's integrity |
| T3 | **Fake or reused photo** (other house, past disaster, AI-generated) | Non-flood photos flagged (4/4 in evaluation); image SHA-256 recorded for duplicate detection | In-app capture with signed time/location (e.g. C2PA), EXIF checks, exterior + interior pair — not implemented |
| T4 | **Prompt injection via text in the photo** | Model returns numbers only under a JSON schema; category decided by code; cross-check with zone score | Adversarial images may still bias the estimate → jury + review band + survey |
| T5 | **AI error and non-determinism** | Same photo re-judged changed category in 4/15 cases. Borderline photos go to a 5-model weighted jury; S ∈ [0.45, 0.55] → human review. Advance on lower bound | Correlated model errors (see §6); small evaluation set (15 photos) |
| T6 | **Double claim in the same disaster** | One credential per (victim, municipality, disaster) — ledger returns `tecDUPLICATE` | Requires one wallet per household (registry-enforced) |
| T7 | **Overpayment after downgrade** | Pending advances are never released (secret withheld) and return on expiry; claimed overpayment is computed per donor and listed for recovery | XRPL payments cannot be clawed back → recovery is an off-chain legal process |
| T8 | **Operator / insider redirects funds** | Escrow destination fixed; program accounts are 2-of-2 multisig (donor + municipality) with master key disabled | An insider could approve a fictitious victim → every approval is on-chain and auditable; add independent auditor signer |
| T9 | **Secret (preimage) leak** | Unique preimage per escrow; leak only allows early release *to the correct victim* | Store secrets in an HSM; never log them (the PoC keeps them in a git-ignored file) |
| T10 | **Oracle key compromise / data tampering** | Score hash anchored on-chain; scores recomputable from inputs | Multiple independent oracle operators, signed inputs |
| T11 | **Privacy** | No names or addresses on-chain; credential URI holds a record hash; photos never committed | Payment amounts and credential categories are public and could be linked to a person if a wallet is de-anonymised; photos are sent to third-party AI APIs (use paid tiers / on-prem models) |
| T12 | **Keeper does not run** | Anyone can submit `EscrowCancel`; funds still only return to donors | Operational monitoring |
| T13 | **Wide-area disaster load / API outages** | Jury only for borderline cases (~20–30 %); results cached; Testnet endpoint fallback | Queueing; advance can tolerate hours, still far faster than weeks |

## 5. Requirements for real deployment

1. **The stablecoin issuer keeps `AllowTrustLineLocking` enabled** on mainnet (Testnet RLUSD already does).
2. **Legal basis** for AI-assisted *provisional* certification and for advancing support before the formal 罹災証明, with an appeal / re-survey path (already exists in the current system).
3. **Victim onboarding**: account reserve and trust line funded by the municipality; custodial or guardian wallets for people without smartphones; proxy claims (supported — `EscrowFinish` can be submitted by anyone but pays only the victim).
4. **Off-ramp**: converting RLUSD to yen for daily spending through licensed providers.
5. **Real data feeds**: Sentinel-1 SAR flood extent, MLIT inundation estimates and gauges, municipal resident registry.
6. **Key management**: HSM for municipal keys and escrow secrets; independent auditor as an additional multisig signer.
7. **Programmability**: when XRPL Smart Escrows (currently on Devnet) reach mainnet, the credential check and the payout rule can move into the escrow itself, removing the municipality from the release path.

## 6. AI evaluation details (preliminary — 15 photos)

**Single model (Gemini 3.8 Flash)**: category match 80 %, advance-overpayment-safe 93 %, all 4 non-flood photos flagged. One overpayment case (below-floor judged as half-destroyed) → motivated the jury.

**Jury, binary decision "water above floor?"** — five models, Nitzan–Paroush weights w = ln(p / (1 − p)):

| Model | p (accuracy) | weight | normalized |
|---|---|---|---|
| Gemini 3.8 Flash | 14/15 | 2.639 | 0.298 |
| Gemini 3.6 Flash | 11/15 | 1.012 | 0.114 |
| Gemini 3.5 Flash-Lite | 13/15 | 1.872 | 0.211 |
| Gemma 4 31B | 10/15 | 0.693 | 0.078 |
| Claude Sonnet 5.5 | 14/15 | 2.639 | 0.298 |

Decision: S = Σ ŵᵢ·voteᵢ; S > 0.55 above floor, S < 0.45 below floor, otherwise human review.

| | Accuracy |
|---|---|
| Poisson-binomial majority, independence assumed | 96.9 % |
| Nitzan–Paroush, independence assumed | 97.9 % |
| Observed weighted vote (no review band) | 93.3 % (14/15) |
| Observed, leave-one-out weights (Laplace) | 86.7 % (13/15) |
| **Observed with review band** | **13 correct, 2 to review, 0 automatic errors** |

The gap between theory and observation comes from **correlated errors**: Gemini 3.6 Flash and Gemma 4 were both wrong on 26.7 % of photos versus 8.9 % expected under independence (both over-predict "above floor"); Claude and Gemini 3.8 Flash were never wrong together. Mixing vendors and keeping a review band matters more than adding similar models. With only 15 photos these numbers indicate a trend, not a benchmark.

## 7. Limitations of this PoC

- Synthetic city and simplified hydraulic model (water surface decreasing linearly from the breach point).
- Evaluation photos are few and not redistributable; ground truth labelled by eye.
- Victims' keys are held by the demo to sign `CredentialAccept`.
- Escrow secrets are stored in a local JSON file (git-ignored).
- Testnet only; no value is moved on Mainnet.
