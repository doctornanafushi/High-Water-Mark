// ステップ8：罹災証明（Credential）の一生を確かめる
//   0. 前回の実行で残っている罹災証明を消す（何度でもやり直せるように）
//   1. 自治体が「仮認定・大規模半壊」の罹災証明を発行
//   2. 承認前の確認 → 「被災者が未承認」で給付できない
//   3. 被災者が承認 → 確認OK
//   4. 同じ災害でもう一度発行しようとする → tecDUPLICATE（二重発行できない）
//   5. 現地調査の結果「全壊」→ 取り消して「本認定・全壊」で再発行 → 被災者が承認
//   6. 別の災害（2025年の別の水害）の罹災証明も発行 → 「繰り返し被災した世帯」と分かる
import type { TxResponse } from "xrpl";
import { connect, loadWallet, rippleTimeAfter, EXPLORER } from "./common.js";
import { issueRisai, acceptRisai, revokeRisai, listRisai, verifyRisai, resultCode } from "./credential.js";

const DISASTER = "KUMA2026";      // 今回の災害
const PAST_DISASTER = "CHIKUMA2025"; // 過去の災害（繰り返し被災のデモ用）

const client = await connect();
const municipal = loadWallet("municipal");
const victim = loadWallet("victim");

function log(label: string, res: TxResponse) {
  console.log(`[${label}] ${resultCode(res)}  ${EXPLORER}${res.result.hash}`);
}
async function show(label: string) {
  const list = await listRisai(client, victim.address);
  console.log(`  ${label}:`);
  if (list.length === 0) console.log("    （なし）");
  for (const c of list) {
    console.log(`    ${c.disasterId}  ${c.stage === "KARI" ? "仮認定" : "本認定"}  区分=${c.category}  承認=${c.accepted ? "済" : "未"}`);
  }
}

// --- 0. 後片付け ---
for (const c of await listRisai(client, victim.address)) {
  if (c.issuer === municipal.address) await revokeRisai(client, municipal, victim.address, c.disasterId);
}
await show("開始時");

// --- 1. 仮認定で発行（有効期限30日）---
console.log("\n[1] オラクル判定にもとづき、仮認定の罹災証明を発行");
log("CredentialCreate 仮・大規模半壊",
  await issueRisai(client, municipal, victim.address,
    { disasterId: DISASTER, stage: "KARI", category: "DAIKIBO", dataHash: "7317e0eaf91279e8" },
    rippleTimeAfter(30 * 24 * 3600)));

// --- 2. 承認前 ---
console.log("\n[2] 承認前に給付の確認");
console.log(`  verify → ${JSON.stringify(await verifyRisai(client, victim.address, municipal.address, DISASTER)).slice(0, 80)}`);

// --- 3. 承認 ---
console.log("\n[3] 被災者が承認");
log("CredentialAccept", await acceptRisai(client, victim, municipal.address, DISASTER));
const v = await verifyRisai(client, victim.address, municipal.address, DISASTER);
console.log(`  verify → ${v.ok ? `OK（${v.credential.stage} / ${v.credential.category}）` : v.reason}`);

// --- 4. 二重発行 ---
console.log("\n[4] 同じ災害でもう一度発行しようとする");
const dup = await issueRisai(client, municipal, victim.address,
  { disasterId: DISASTER, stage: "KARI", category: "ZENKAI", dataHash: "0000000000000000" });
console.log(`  結果: ${resultCode(dup)}（tecDUPLICATE なら正しい）`);

// --- 5. 本認定へ更新 ---
console.log("\n[5] 現地調査で全壊と判明 → 取り消して本認定で再発行");
log("CredentialDelete", await revokeRisai(client, municipal, victim.address, DISASTER));
log("CredentialCreate 本・全壊",
  await issueRisai(client, municipal, victim.address,
    { disasterId: DISASTER, stage: "HON", category: "ZENKAI", dataHash: "a1b2c3d4e5f60718" },
    rippleTimeAfter(365 * 24 * 3600)));
log("CredentialAccept", await acceptRisai(client, victim, municipal.address, DISASTER));

// --- 6. 繰り返し被災 ---
console.log("\n[6] 過去の災害の罹災証明も持っている世帯");
log("CredentialCreate 過去の災害",
  await issueRisai(client, municipal, victim.address,
    { disasterId: PAST_DISASTER, stage: "HON", category: "CHUKIBO", dataHash: "ffeeddccbbaa9988" }));
log("CredentialAccept", await acceptRisai(client, victim, municipal.address, PAST_DISASTER));

await show("最終状態");
const accepted = (await listRisai(client, victim.address)).filter((c) => c.accepted && c.stage === "HON");
console.log(`  → 本認定の罹災証明が ${accepted.length} 件。${accepted.length >= 2 ? "繰り返し被災した世帯として上乗せ給付の対象" : ""}`);

await client.disconnect();
