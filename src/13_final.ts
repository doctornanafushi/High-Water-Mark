// ステップ13：本認定と後払い
//   data/survey.json（市の現地調査の結果）をもとに：
//     1. 仮認定の罹災証明を取り消し、本認定の罹災証明を発行（全ドナーが同じ1枚を参照する）
//     2. プログラムごとに精算する
//          本認定の総額  = そのプログラムの amounts[本認定の区分]（対象外なら0）
//          受け取り済み  = そのプログラムから、その人がすでに受け取った額（先払い＋後払い）
//          未請求        = まだ受け取っていない先払いエスクロー
//        ・総額 ≥ 受け取り済み＋未請求 → 未請求の先払いはそのまま受け取ってよい。差額を後払いエスクローで
//        ・総額 ≥ 受け取り済み         → 未請求の先払いは秘密の値を出さない（期限後に返還）。差額を後払いで
//        ・総額 < 受け取り済み         → 払いすぎ。差額を返還請求リスト（data/clawback.json）へ
//        ※ XRPLのエスクローは期限前にキャンセルできない。だから「払わない」ときは
//          自治体が秘密の値を出さず、期限が来たらキーパーが返還する
//     3. 後払いエスクローを作り、本調査で確定した人は受け取りまで実行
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

  // --- 1. 本認定の罹災証明 ---
  for (const c of await listRisai(client, victim.address)) {
    if (c.issuer === municipal.address && c.disasterId === disasterId) await revokeRisai(client, municipal, victim.address, disasterId);
  }
  console.log(`  罹災証明（本・${cat}）発行: ${resultCode(await issueRisai(client, municipal, victim.address,
    { disasterId, stage: "HON", category: cat, dataHash: "survey-" + s.claimId.slice(-4) }, rippleTimeAfter(365 * 24 * 3600)))}`);
  console.log(`  被災者の承認: ${resultCode(await acceptRisai(client, victim, municipal.address, disasterId))}`);

  // --- 2. プログラムごとの精算 ---
  const ctx = await householdContext(client, s.claimId, victim.address, municipal.address, disasterId);
  console.log(`  世帯: ${ctx.household}人${ctx.repeatVictim ? " / 繰り返し被災した世帯" : ""}`);
  // 先払い・後払いの両方を数える（2回実行しても二重に払わないように）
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

    // --- 3. 後払いエスクロー ---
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

    // 本調査で確定しているので、そのまま受け取りまで（実際は被災者の請求を待つ）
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
