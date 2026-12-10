// Step 13: final certification and remaining payout
//   Based on data/survey.json (the city's field survey):
//     1. delete the provisional certificate and issue the FINAL one (all donors read this same certificate)
//     2. settle per program
//          final total = the program's amounts[final category] (0 if not covered)
//          claimed     = what this person already received from this program (advance + remaining)
//          pending     = advance escrows not yet released
//        • total ≥ claimed + pending → pending advances may be released; pay the difference as a remaining escrow
//        • total ≥ claimed           → withhold the pending advances' secrets (returned after expiry); pay the difference
//        • total < claimed           → overpaid; add the difference to the clawback list (data/clawback.json)
//        Note: an XRPL escrow cannot be cancelled before its deadline. So to "not pay",
//          the municipality simply never reveals the secret, and the keeper returns it after expiry
//     3. create the remaining-payout escrows; for confirmed claims, release them too
import { type EscrowCreate, type EscrowFinish, type Wallet } from "xrpl";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { connect, loadWallet, rippleTimeAfter, assertSuccess, EXPLORER } from "./common.js";
import { makeCondition } from "./condition.js";
import { tokenAmount, tokenBalance , rlusdIssuer } from "./token.js";
import { submitMultisigned } from "./multisig.js";
import { issueRisai, acceptRisai, revokeRisai, listRisai, resultCode } from "./credential.js";
import { loadPrograms, entitlement } from "./rules/engine.js";
import { householdContext } from "./rules/household.js";
import { loadEscrows, upsertEscrow, type EscrowRecord } from "./escrow-store.js";
import { CATEGORY_LABEL, CATEGORY_RANK, type DamageCategory } from "./oracle/schema.js";

const WALLET_OF_CLAIM: Record<string, string> = { "MOCK-0001": "victim", "MOCK-0003": "victim2" };
const REMAINING_VALID_SEC = Number(process.env.REMAINING_VALID_SEC ?? 900);
const round2 = (x: number) => Math.round(x * 100) / 100;

const client = await connect();
const issuer = { address: rlusdIssuer() };
const municipal = loadWallet("municipal");
const programs = loadPrograms();
const disasterId = JSON.parse(readFileSync("data/eligibility.json", "utf8")).disasterId as string;
const survey = JSON.parse(readFileSync("data/survey.json", "utf8")).results as
  { claimId: string; final_category: DamageCategory; memo: string }[];
const clawback: { claimId: string; program: string; overpaid: number; reason: string }[] =
  existsSync("data/clawback.json") ? JSON.parse(readFileSync("data/clawback.json", "utf8")) : [];

for (const s of survey) {
  const walletName = WALLET_OF_CLAIM[s.claimId];
  if (!walletName) continue;
  const victim: Wallet = loadWallet(walletName);
  const cat = s.final_category;
  console.log(`\n=== ${s.claimId}（${walletName}）本調査の結果: ${CATEGORY_LABEL[cat]}（${s.memo}）===`);

  // --- 1. Final certificate ---
  for (const c of await listRisai(client, victim.address)) {
    if (c.issuer === municipal.address && c.disasterId === disasterId) await revokeRisai(client, municipal, victim.address, disasterId);
  }
  console.log(`  罹災証明（本・${cat}）発行: ${resultCode(await issueRisai(client, municipal, victim.address,
    { disasterId, stage: "HON", category: cat, dataHash: "survey-" + s.claimId.slice(-4) }, rippleTimeAfter(365 * 24 * 3600)))}`);
  console.log(`  被災者の承認: ${resultCode(await acceptRisai(client, victim, municipal.address, disasterId))}`);

  // --- 2. Settle per program ---
  const ctx = await householdContext(client, s.claimId, victim.address, municipal.address, disasterId);
  console.log(`  世帯: ${ctx.household}人${ctx.repeatVictim ? " / 繰り返し被災した世帯" : ""}`);
  // count both advances and remaining payouts (so a rerun never pays twice)
  const mine = loadEscrows().filter((e) => e.claimId === s.claimId);
  for (const p of programs) {
    const ent = entitlement(p, cat, ctx);
    const total = ent.eligible ? ent.total : 0;
    const claimed = round2(mine.filter((e) => e.program === p.key && e.status === "claimed").reduce((a, e) => a + e.amount, 0));
    const pendings = mine.filter((e) => e.program === p.key && e.status === "pending");
    const pendingSum = round2(pendings.reduce((a, e) => a + e.amount, 0));
    if (total === 0 && claimed === 0 && pendingSum === 0) {
      console.log(`  - ${p.key}: 対象外・支払いなし`);
      continue;
    }

    let remaining = 0;
    let note = "";
    if (total >= claimed + pendingSum) {
      remaining = round2(total - claimed - pendingSum);
      note = pendingSum ? `未請求の先払い ${pendingSum} はそのまま受け取り可` : "";
    } else if (total >= claimed) {
      remaining = round2(total - claimed);
      note = `未請求の先払い ${pendingSum} は秘密の値を出さない → 期限後に返還`;
    } else {
      const overpaid = round2(claimed - total);
      note = `払いすぎ ${overpaid} → 返還請求リストへ` + (pendingSum ? ` / 未請求の先払い ${pendingSum} は返還` : "");
      clawback.push({ claimId: s.claimId, program: p.key, overpaid, reason: `仮認定より本認定が軽い（本認定 ${cat}）` });
    }
    console.log(`  - ${p.key}: 本認定の総額 ${total}${ent.notes.length ? `（${ent.notes.join("・")}）` : ""} / 受け取り済み ${claimed} / 未請求 ${pendingSum} → 後払い ${remaining}${note ? `（${note}）` : ""}`);

    // --- 3. Remaining-payout escrows ---
    if (remaining <= 0) continue;
    const prog = loadWallet(`program_${p.key}`);
    const cc = makeCondition();
    const cancelAfter = rippleTimeAfter(REMAINING_VALID_SEC);
    const tx: EscrowCreate = {
      TransactionType: "EscrowCreate",
      Account: prog.address,
      Destination: victim.address,
      Amount: tokenAmount(issuer.address, String(remaining)),
      Condition: cc.condition,
      CancelAfter: cancelAfter,
    };
    const { res, prepared } = await submitMultisigned(client, tx, [loadWallet(p.signer), municipal]);
    assertSuccess(res, `    ${p.key} 後払い ${remaining} RLUSD`);
    const rec: EscrowRecord = {
      id: `${p.key}:${prepared.Sequence}`, program: p.key, owner: prog.address, sequence: prepared.Sequence!,
      destination: victim.address, claimId: s.claimId, kind: "remaining", category: cat, amount: remaining,
      condition: cc.condition, fulfillment: cc.fulfillment, cancelAfter, status: "pending", createTx: res.result.hash,
    };
    upsertEscrow(rec);

    // confirmed by the survey, so release right away (in reality, wait for the victim's claim)
    const fin: EscrowFinish = {
      TransactionType: "EscrowFinish", Account: municipal.address, Owner: rec.owner,
      OfferSequence: rec.sequence, Condition: rec.condition, Fulfillment: rec.fulfillment,
    };
    const r = await client.submitAndWait(fin, { wallet: municipal, autofill: true });
    console.log(`    受け取り: ${resultCode(r)}  ${EXPLORER}${r.result.hash}`);
    if (resultCode(r) === "tesSUCCESS") upsertEscrow({ ...rec, status: "claimed", closeTx: r.result.hash });
  }
  console.log(`  被災者の残高: ${await tokenBalance(client, victim.address, issuer.address)} RLUSD`);
}

writeFileSync("data/clawback.json", JSON.stringify(clawback, null, 2));
console.log(`\n返還請求リスト: ${clawback.length} 件（data/clawback.json）`);
console.log("未請求のまま残った先払いは、期限が来たら npm run keeper で各プログラムに返還されます");
await client.disconnect();
