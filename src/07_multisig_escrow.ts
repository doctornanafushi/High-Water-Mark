// Step 7: create escrows from the multisig program account
//   0. show that nobody can move the funds alone
//        - signed with program's own (master) key → rejected with tefMASTER_DISABLED
//        - signed by donor alone              → rejected with tefBAD_QUORUM
//   A. signed by donor + municipal → 100 RLUSD escrow → victim receives it
//   B. signed by both → 50 RLUSD escrow (deadline ~1 min) → unclaimed → returned after the deadline
//      It returns to program (= the national account), so funds never mix with other donors
import { type EscrowCreate, type EscrowFinish, type EscrowCancel } from "xrpl";
import { connect, loadWallet, rippleTimeAfter, assertSuccess, sleep } from "./common.js";
import { makeCondition, type CryptoCondition } from "./condition.js";
import { tokenAmount, tokenBalance } from "./token.js";
import { submitMultisigned, submitExpectFailure } from "./multisig.js";

const WAIT_SEC = 60;

const client = await connect();
const issuer = loadWallet("issuer");
const program = loadWallet("program");
const donor = loadWallet("donor");
const municipal = loadWallet("municipal");
const victim = loadWallet("victim");

async function showBalances(label: string) {
  const p = await tokenBalance(client, program.address, issuer.address);
  const v = await tokenBalance(client, victim.address, issuer.address);
  console.log(`  ${label}: program ${p} / victim ${v}（模擬RLUSD）`);
}

function escrowTx(value: string, cc: CryptoCondition, cancelAfterSec: number): EscrowCreate {
  return {
    TransactionType: "EscrowCreate",
    Account: program.address, // creator = the national program account
    Destination: victim.address,
    Amount: tokenAmount(issuer.address, value),
    Condition: cc.condition,
    CancelAfter: rippleTimeAfter(cancelAfterSec),
  };
}

await showBalances("開始時");

// --- 0. Nobody can move the funds alone ---
console.log("\n[0] 1人では動かせないことを確認");
const probe = escrowTx("1", makeCondition(), 600);
{
  const prepared = await client.autofill(probe);
  const code = await submitExpectFailure(client, program.sign(prepared).tx_blob);
  console.log(`  program のマスターキーで署名 → ${code}（拒否されるのが正しい）`);
}
{
  const prepared = await client.autofill(probe, 1);
  const code = await submitExpectFailure(client, donor.sign(prepared, true).tx_blob);
  console.log(`  donor 1人だけで署名        → ${code}（拒否されるのが正しい）`);
}

// --- A. Two signatures → escrow → release ---
console.log("\n[A] 2人で署名してエスクロー → 受け取り");
const ccA = makeCondition();
const a = await submitMultisigned(client, escrowTx("100", ccA, 600), [donor, municipal]);
assertSuccess(a.res, "EscrowCreate 100 RLUSD（マルチシグ）");
await showBalances("ロック後");
const finish: EscrowFinish = {
  TransactionType: "EscrowFinish",
  Account: municipal.address,
  Owner: program.address,
  OfferSequence: a.prepared.Sequence!,
  Condition: ccA.condition,
  Fulfillment: ccA.fulfillment,
};
assertSuccess(await client.submitAndWait(finish, { wallet: municipal, autofill: true }), "EscrowFinish");
await showBalances("受け取り後");

// --- B. Unclaimed → expired → returned to program ---
console.log("\n[B] 未請求 → 失効 → program に返還");
const ccB = makeCondition();
const b = await submitMultisigned(client, escrowTx("50", ccB, WAIT_SEC), [donor, municipal]);
assertSuccess(b.res, "EscrowCreate 50 RLUSD（マルチシグ）");
await showBalances("ロック後");
console.log(`  期限が過ぎるまで ${WAIT_SEC + 15} 秒待ちます…`);
await sleep((WAIT_SEC + 15) * 1000);
// anyone may send EscrowCancel (even if victim sends it, the funds go back to program)
const cancel: EscrowCancel = {
  TransactionType: "EscrowCancel",
  Account: victim.address,
  Owner: program.address,
  OfferSequence: b.prepared.Sequence!,
};
assertSuccess(await client.submitAndWait(cancel, { wallet: victim, autofill: true }), "EscrowCancel");
await showBalances("返還後");

await client.disconnect();
