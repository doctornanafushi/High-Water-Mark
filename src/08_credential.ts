// Step 8: the life cycle of a damage certificate (XRPL Credential)
//   0. delete certificates left from a previous run (so this can be rerun)
//   1. the municipality issues a PROVISIONAL certificate: large-scale half-destroyed
//   2. check before acceptance → not payable because the victim has not accepted it
//   3. the victim accepts → check passes
//   4. issue again for the same disaster → tecDUPLICATE (no double issuance)
//   5. field survey says fully destroyed → delete and re-issue as FINAL / fully destroyed → victim accepts
//   6. also issue a certificate for another disaster (a 2025 flood) → identifies a repeat-victim household
import type { TxResponse } from "xrpl";
import { connect, loadWallet, rippleTimeAfter, EXPLORER } from "./common.js";
import { issueRisai, acceptRisai, revokeRisai, listRisai, verifyRisai, resultCode } from "./credential.js";

const DISASTER = "KUMA2026";      // this disaster
const PAST_DISASTER = "CHIKUMA2025"; // a past disaster (for the repeat-victim demo)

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

// --- 0. Clean up ---
for (const c of await listRisai(client, victim.address)) {
  if (c.issuer === municipal.address) await revokeRisai(client, municipal, victim.address, c.disasterId);
}
await show("開始時");

// --- 1. Issue as provisional (valid for 30 days) ---
console.log("\n[1] オラクル判定にもとづき、仮認定の罹災証明を発行");
log("CredentialCreate 仮・大規模半壊",
  await issueRisai(client, municipal, victim.address,
    { disasterId: DISASTER, stage: "KARI", category: "DAIKIBO", dataHash: "7317e0eaf91279e8" },
    rippleTimeAfter(30 * 24 * 3600)));

// --- 2. Before acceptance ---
console.log("\n[2] 承認前に給付の確認");
console.log(`  verify → ${JSON.stringify(await verifyRisai(client, victim.address, municipal.address, DISASTER)).slice(0, 80)}`);

// --- 3. Acceptance ---
console.log("\n[3] 被災者が承認");
log("CredentialAccept", await acceptRisai(client, victim, municipal.address, DISASTER));
const v = await verifyRisai(client, victim.address, municipal.address, DISASTER);
console.log(`  verify → ${v.ok ? `OK（${v.credential.stage} / ${v.credential.category}）` : v.reason}`);

// --- 4. Double issuance ---
console.log("\n[4] 同じ災害でもう一度発行しようとする");
const dup = await issueRisai(client, municipal, victim.address,
  { disasterId: DISASTER, stage: "KARI", category: "ZENKAI", dataHash: "0000000000000000" });
console.log(`  結果: ${resultCode(dup)}（tecDUPLICATE なら正しい）`);

// --- 5. Upgrade to final ---
console.log("\n[5] 現地調査で全壊と判明 → 取り消して本認定で再発行");
log("CredentialDelete", await revokeRisai(client, municipal, victim.address, DISASTER));
log("CredentialCreate 本・全壊",
  await issueRisai(client, municipal, victim.address,
    { disasterId: DISASTER, stage: "HON", category: "ZENKAI", dataHash: "a1b2c3d4e5f60718" },
    rippleTimeAfter(365 * 24 * 3600)));
log("CredentialAccept", await acceptRisai(client, victim, municipal.address, DISASTER));

// --- 6. Repeat victim ---
console.log("\n[6] 過去の災害の罹災証明も持っている世帯");
log("CredentialCreate 過去の災害",
  await issueRisai(client, municipal, victim.address,
    { disasterId: PAST_DISASTER, stage: "HON", category: "CHUKIBO", dataHash: "ffeeddccbbaa9988" }));
log("CredentialAccept", await acceptRisai(client, victim, municipal.address, PAST_DISASTER));

await show("最終状態");
const accepted = (await listRisai(client, victim.address)).filter((c) => c.accepted && c.stage === "HON");
console.log(`  → 本認定の罹災証明が ${accepted.length} 件。${accepted.length >= 2 ? "繰り返し被災した世帯として上乗せ給付の対象" : ""}`);

await client.disconnect();
