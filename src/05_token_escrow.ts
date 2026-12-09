// ステップ5：模擬RLUSDでのエスクロー
//   A. 100 RLUSD のエスクロー → 秘密の値を出して victim が受け取る
//   B.  50 RLUSD のエスクロー（期限 約1分）→ 誰も請求しない → 期限後に返還
// XRPのときとの違いは Amount が「通貨コード・発行者・数量」のオブジェクトになることだけ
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

// 秘密の値つき・期限つきのトークンエスクローを作り、そのSequenceを返す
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

// --- A. 受け取り ---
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

// --- B. 失効と返還 ---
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
