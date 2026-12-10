// Step 5: escrow with mock RLUSD
//   A. 100 RLUSD escrow → secret revealed → victim receives it
//   B.  50 RLUSD escrow (deadline ~1 min) → nobody claims → returned after the deadline
// The only difference from XRP: Amount is an object {currency, issuer, value}
import { type EscrowCreate, type EscrowFinish, type EscrowCancel, type Wallet } from "xrpl";
import { connect, loadWallet, rippleTimeAfter, assertSuccess, sleep } from "./common.js";
import { makeCondition, type CryptoCondition } from "./condition.js";
import { tokenAmount, tokenBalance } from "./token.js";

const WAIT_SEC = 60;

const client = await connect();
const issuer = loadWallet("issuer");
const donor = loadWallet("donor");
const victim = loadWallet("victim");
const municipal = loadWallet("municipal");

async function showBalances(label: string) {
  const d = await tokenBalance(client, donor.address, issuer.address);
  const v = await tokenBalance(client, victim.address, issuer.address);
  console.log(`  ${label}: donor ${d} / victim ${v}（模擬RLUSD）`);
}

// Create a token escrow with a secret condition and a deadline; return its Sequence
async function createTokenEscrow(from: Wallet, to: string, value: string, cc: CryptoCondition, cancelAfterSec: number) {
  const tx: EscrowCreate = {
    TransactionType: "EscrowCreate",
    Account: from.address,
    Destination: to,
    Amount: tokenAmount(issuer.address, value),
    Condition: cc.condition,
    CancelAfter: rippleTimeAfter(cancelAfterSec),
  };
  const prepared = await client.autofill(tx);
  assertSuccess(await client.submitAndWait(prepared, { wallet: from }), `EscrowCreate ${value} RLUSD`);
  return prepared.Sequence!;
}

await showBalances("開始時");

// --- A. Release ---
console.log("\n[A] 請求 → 受け取り");
const ccA = makeCondition();
const seqA = await createTokenEscrow(donor, victim.address, "100", ccA, 600);
await showBalances("ロック後");
const finish: EscrowFinish = {
  TransactionType: "EscrowFinish",
  Account: municipal.address,
  Owner: donor.address,
  OfferSequence: seqA,
  Condition: ccA.condition,
  Fulfillment: ccA.fulfillment,
};
assertSuccess(await client.submitAndWait(finish, { wallet: municipal, autofill: true }), "EscrowFinish");
await showBalances("受け取り後");

// --- B. Expiry and return ---
console.log("\n[B] 未請求 → 失効 → 返還");
const ccB = makeCondition();
const seqB = await createTokenEscrow(donor, victim.address, "50", ccB, WAIT_SEC);
await showBalances("ロック後");
console.log(`  期限が過ぎるまで ${WAIT_SEC + 15} 秒待ちます…`);
await sleep((WAIT_SEC + 15) * 1000);
const cancel: EscrowCancel = {
  TransactionType: "EscrowCancel",
  Account: municipal.address,
  Owner: donor.address,
  OfferSequence: seqB,
};
assertSuccess(await client.submitAndWait(cancel, { wallet: municipal, autofill: true }), "EscrowCancel");
await showBalances("返還後");

await client.disconnect();
