// ステップ11：先払い
//   data/eligibility.json の判定結果から、先払いできる申請（ADVANCE）について：
//     1. 自治体が「仮認定」の罹災証明を発行し、被災者が承認する（デモでは被災者の鍵もこちらで持つ）
//     2. verifyRisai で罹災証明をチェーンから確認
//     3. ルールエンジンで、プログラムごとの先払い額を計算
//     4. 各プログラム口座から、マルチシグ（ドナー＋自治体）で先払いエスクローを作る
//        秘密の値は自治体だけが持つ data/escrows.json に保存
//     5. 申請A は「請求 → 本人確認 → 受け取り」まで実行
//        申請B は請求しないまま残す（期限切れ → 返還 のデモ用。次のキーパーで回収）
import { type EscrowCreate, type EscrowFinish, type Wallet } from "xrpl";
import { readFileSync } from "node:fs";
import { connect, loadWallet, rippleTimeAfter, assertSuccess, EXPLORER } from "./common.js";
import { makeCondition } from "./condition.js";
import { tokenAmount, tokenBalance , rlusdIssuer } from "./token.js";
import { submitMultisigned } from "./multisig.js";
import { issueRisai, acceptRisai, revokeRisai, listRisai, verifyRisai, resultCode } from "./credential.js";
import { loadPrograms, planAdvance } from "./rules/engine.js";
import { householdContext } from "./rules/household.js";
import { upsertEscrow, loadEscrows, type EscrowRecord } from "./escrow-store.js";
import { CATEGORY_LABEL } from "./oracle/schema.js";
import type { Decision } from "./eligibility/decide.js";

// 申請ID → 被災者口座（デモ用の対応づけ。本番は台帳に登録された口座）
const WALLET_OF_CLAIM: Record<string, string> = { "MOCK-0001": "victim", "MOCK-0003": "victim2" };
// 請求まで進める申請（それ以外は未請求のまま残す）
const CLAIM_NOW = new Set(["MOCK-0001"]);

const client = await connect();
const issuer = { address: rlusdIssuer() };
const municipal = loadWallet("municipal");
const programs = loadPrograms();
const { disasterId, results } = JSON.parse(readFileSync("data/eligibility.json", "utf8")) as {
  disasterId: string;
  results: (Decision & { label: string })[];
};

async function showPools(label: string) {
  const parts = [];
  for (const p of programs) {
    parts.push(`${p.key} ${await tokenBalance(client, loadWallet(`program_${p.key}`).address, issuer.address)}`);
  }
  console.log(`  [プール残高 ${label}] ${parts.join(" / ")}`);
}

await showPools("開始時");

// 同じ申請IDが複数行ある（E・Gなど）ので、ADVANCE のものだけ・申請IDごとに1回
const done = new Set<string>();
for (const d of results) {
  if (d.decision !== "ADVANCE" || done.has(d.claimId)) continue;
  done.add(d.claimId);
  // すでに先払いしている申請は二重に払わない（やり直すときは data/escrows.json を消す）
  if (loadEscrows().some((e) => e.claimId === d.claimId && e.kind === "advance")) {
    console.log(`${d.label}: 先払い済みなので飛ばします`);
    continue;
  }
  const walletName = WALLET_OF_CLAIM[d.claimId];
  if (!walletName) { console.log(`${d.label}: デモ用の口座がないので飛ばします`); continue; }
  const victim: Wallet = loadWallet(walletName);

  console.log(`\n=== ${d.label}（${d.claimId} → ${walletName}）先払い率 ${d.ratio * 100}% / ${CATEGORY_LABEL[d.advanceCategory!]}基準 ===`);

  // --- 1. 仮認定の罹災証明（既存のこの災害の証明があれば取り消してから）---
  for (const c of await listRisai(client, victim.address)) {
    if (c.issuer === municipal.address && c.disasterId === disasterId) {
      await revokeRisai(client, municipal, victim.address, disasterId);
    }
  }
  const ic = await issueRisai(client, municipal, victim.address,
    { disasterId, stage: "KARI", category: d.advanceCategory!, dataHash: (d.recordHash ?? "").slice(0, 16) },
    rippleTimeAfter(30 * 24 * 3600));
  console.log(`  罹災証明（仮・${d.advanceCategory}）発行: ${resultCode(ic)}`);
  console.log(`  被災者の承認: ${resultCode(await acceptRisai(client, victim, municipal.address, disasterId))}`);

  // --- 2. 確認 ---
  const v = await verifyRisai(client, victim.address, municipal.address, disasterId);
  if (!v.ok) { console.log(`  罹災証明の確認に失敗: ${v.reason}。先払いしません`); continue; }
  console.log(`  罹災証明の確認: OK（${v.credential.stage} / ${v.credential.category}）`);

  // --- 3〜4. プログラムごとに先払いエスクロー ---
  const ctx = await householdContext(client, d.claimId, victim.address, municipal.address, disasterId);
  console.log(`  世帯: ${ctx.household}人${ctx.repeatVictim ? " / 繰り返し被災した世帯（過去の災害の本認定あり）" : ""}`);
  const plan = planAdvance(d, programs, ctx);
  const created: EscrowRecord[] = [];
  for (const pay of plan) {
    const p = programs.find((x) => x.key === pay.program)!;
    if (!pay.eligible) { console.log(`  - ${p.name}: 対象外（${pay.reason}）`); continue; }
    const prog = loadWallet(`program_${p.key}`);
    const signer = loadWallet(p.signer);
    const cc = makeCondition();
    const cancelAfter = rippleTimeAfter(Number(process.env.ADVANCE_VALID_SEC ?? p.advance_valid_sec));
    const tx: EscrowCreate = {
      TransactionType: "EscrowCreate",
      Account: prog.address,
      Destination: victim.address,
      Amount: tokenAmount(issuer.address, String(pay.advance)),
      Condition: cc.condition,
      CancelAfter: cancelAfter,
    };
    const { res, prepared } = await submitMultisigned(client, tx, [signer, municipal]);
    assertSuccess(res, `  ${p.key} 先払い ${pay.advance} RLUSD（総額 ${pay.total} × ${pay.ratio! * 100}%｜${pay.notes!.join("・")}）`);
    const rec: EscrowRecord = {
      id: `${p.key}:${prepared.Sequence}`,
      program: p.key,
      owner: prog.address,
      sequence: prepared.Sequence!,
      destination: victim.address,
      claimId: d.claimId,
      kind: "advance",
      category: pay.category!,
      amount: pay.advance!,
      condition: cc.condition,
      fulfillment: cc.fulfillment,
      cancelAfter,
      status: "pending",
      createTx: res.result.hash,
    };
    upsertEscrow(rec);
    created.push(rec);
  }
  const sum = created.reduce((s, e) => s + e.amount, 0);
  console.log(`  先払い合計: ${sum} RLUSD（${created.length}つのプログラムから。それぞれ別のエスクロー）`);

  // --- 5. 請求 → 受け取り ---
  if (!CLAIM_NOW.has(d.claimId)) {
    console.log("  → 未請求のまま残します（期限が来たら各プログラムに返還される）");
    continue;
  }
  console.log("  被災者が請求 → 自治体が本人確認 → 秘密の値を出して受け取り");
  const before = await tokenBalance(client, victim.address, issuer.address);
  for (const e of created) {
    const fin: EscrowFinish = {
      TransactionType: "EscrowFinish",
      Account: municipal.address, // 代理で実行しても、お金は被災者にしか行かない
      Owner: e.owner,
      OfferSequence: e.sequence,
      Condition: e.condition,
      Fulfillment: e.fulfillment,
    };
    const r = await client.submitAndWait(fin, { wallet: municipal, autofill: true });
    console.log(`    ${e.program} ${e.amount} RLUSD 受け取り: ${resultCode(r)}  ${EXPLORER}${r.result.hash}`);
    if (resultCode(r) === "tesSUCCESS") upsertEscrow({ ...e, status: "claimed", closeTx: r.result.hash });
  }
  const after = await tokenBalance(client, victim.address, issuer.address);
  console.log(`  被災者の残高: ${before} → ${after} RLUSD`);
}

await showPools("終了時");
await client.disconnect();
