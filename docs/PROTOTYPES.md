# From prototypes to the integrated system

Before the coding sessions I wrote small, single-purpose prototypes to learn how each XRPL primitive behaves on Testnet. They are kept in the repo as `src/01`–`src/08`, unchanged in purpose, so the path from "does this primitive work?" to "the full relief flow" stays visible. Everything from `src/09` on, plus `rules/`, `eligibility/`, `oracle/`, `dashboard/` and the verification scripts, is the integrated system built on top of them.

## What each prototype proved, and where it lives now

| Prototype | What it proved on Testnet | Reused as (shared module) | Used by the integrated flow in |
|---|---|---|---|
| `01_setup.ts` | Faucet accounts, wallet storage | `common.ts` (`connect` with endpoint fallback, `saveWallets` / `addWallets`, `rippleTimeAfter`, `assertSuccess`) | every script |
| `02_escrow_finish.ts` | PREIMAGE-SHA-256 escrow: only the secret releases it, and only to the fixed `Destination` | `condition.ts` (`makeCondition`), `escrow-store.ts` (secrets kept off-chain by the municipality) | `11_advance.ts`, `13_final.ts` |
| `03_escrow_cancel.ts` | No cancel before `CancelAfter` (`tecNO_PERMISSION`), no finish after it, anyone can cancel after it and funds go back to the creator | `keeper-lib.ts` (`runKeeper`) | `12_keeper.ts`, dashboard "run keeper" button |
| `04_token_setup.ts` | Issuer flags for escrowable tokens (`AllowTrustLineLocking`, XLS-85); checked whether Testnet RLUSD allows it | `token.ts` (`tokenAmount`, `rlusdIssuer`, mock vs. real RLUSD), `treasury.ts` | `10_programs_setup.ts` |
| `05_token_escrow.ts` | The same escrow logic works with an RLUSD amount | `token.ts` | `11_advance.ts`, `13_final.ts` |
| `06_multisig_setup.ts` | Program account with `SignerListSet` (quorum 2) and a disabled master key | logic moved into `10_programs_setup.ts` (now 4 donors, plus a rules-hash Memo) | `10_programs_setup.ts`, `verify-programs.ts` |
| `07_multisig_escrow.ts` | Escrows created by the multisig account; `tefMASTER_DISABLED` and `tefBAD_QUORUM` when one party acts alone | `multisig.ts` (`submitMultisigned`) | `11_advance.ts`, `13_final.ts` |
| `08_credential.ts` | Credential life cycle: issue → accept → `tecDUPLICATE` → delete & re-issue; repeat-victim detection | `credential.ts` (`issueRisai`, `acceptRisai`, `revokeRisai`, `verifyRisai`, `listRisai`) | `11_advance.ts`, `13_final.ts`, `rules/household.ts` |

## What integration added

The prototypes each showed one guarantee in isolation, for one donor and one victim. Integration turned them into one flow with four donors and real decisions:

1. **One source of truth for money movement.** Every escrow in the integrated flow is created through the same three modules: `condition.ts` for the secret, `multisig.ts` for donor + municipality signatures, and `token.ts` for the RLUSD amount. The prototypes duplicated this code per script.
2. **Eligibility feeds the credential.** `eligibility/` and `oracle/` (new) decide each claim. Their result becomes the URI of the credential from `credential.ts`, and the zone-score hash is anchored on-ledger (`09_eligibility.ts`).
3. **Rules decide the amounts.** `rules/engine.ts` (new) computes each donor's advance and remaining payout from the credential category, household size and repeat-victim status (read back from the chain by `rules/household.ts`). Each donor's rules are hashed on-ledger when its program account goes live.
4. **Two stages instead of one escrow.** `11_advance.ts` (provisional credential → advance) and `13_final.ts` (final credential → remaining payout, withheld secrets, clawback list) combine the finish and cancel behaviour from prototypes 02 and 03.
5. **Expiry as a service.** The one-off cancel in prototype 03 became `keeper-lib.ts`. It is used by `12_keeper.ts` (once or in watch mode) and by the dashboard.
6. **Checkable from outside.** `verify-programs.ts` reads every program account back from the ledger (SignerList, master key, rules hash). `verify-evidence.ts` re-checks every transaction of the recorded run.
7. **One command.** `demo.ts` runs 01 → 04 (mock RLUSD only) → 08 → 10 → 09 → 11 → 13 → 12 → `verify-programs`, with fresh accounts every time, locally or in Docker.

The prototypes can still be run one by one (`npm run setup`, `npm run finish`, `npm run cancel`, `npm run token-setup`, `npm run token-escrow`, `npm run multisig-setup`, `npm run multisig-escrow`, `npm run credential`) to see each primitive on its own.
