// ステップ2：「請求 → 本人確認 → 受け取り」の流れ
//   1. donor が victim 宛てに、秘密の値つき・期限つきのエスクローを作る
//   2. （本人確認ができたとして）municipal が秘密の値を出して EscrowFinish を送る
//   3. お金が victim に届く
import { xrpToDrops, type EscrowCreate, type EscrowFinish } from "xrpl";
import { connect, loadWallet, rippleTimeAfter, assertSuccess } from "./common.js";
import { makeCondition } from "./condition.js";

const client = await connect();
const donor = loadWallet("donor");
const victim = loadWallet("victim");
const municipal = loadWallet("municipal");

const cc = makeCondition(); // 本番ではこの preimage を自治体側で安全に保管する

// --- 1. エスクロー作成 ---
const create: EscrowCreate = {
  TransactionType: "EscrowCreate",
  Account: donor.address,
  Destination: victim.address,     // 受け取れるのはこの口座だけ（途中で変えられない）
  Amount: xrpToDrops("10"),        // 10 XRP（drops単位：1 XRP = 1,000,000 drops）
  Condition: cc.condition,         // 秘密の値のハッシュ
  CancelAfter: rippleTimeAfter(600), // 10分後に失効
};
const prepared = await client.autofill(create);
const escrowSequence = prepared.Sequence!; // 後でエスクローを指定するのに使う
const createRes = await client.submitAndWait(prepared, { wallet: donor });
assertSuccess(createRes, "EscrowCreate");

const before = await client.getXrpBalance(victim.address);
console.log(`victim の残高（受け取り前）: ${before} XRP`);

// --- 2. 受け取り（本人確認が済んだ想定）---
// EscrowFinish は誰が送ってもよいが、お金は必ず Destination（victim）に行く
const finish: EscrowFinish = {
  TransactionType: "EscrowFinish",
  Account: municipal.address,
  Owner: donor.address,          // エスクローを作った口座
  OfferSequence: escrowSequence, // EscrowCreate の Sequence
  Condition: cc.condition,
  Fulfillment: cc.fulfillment,   // 秘密の値（この取引でチェーン上に公開される）
};
// 秘密つきの EscrowFinish は手数料が少し高い。autofill が自動で計算してくれる
const finishRes = await client.submitAndWait(finish, { wallet: municipal, autofill: true });
assertSuccess(finishRes, "EscrowFinish");

const after = await client.getXrpBalance(victim.address);
console.log(`victim の残高（受け取り後）: ${after} XRP`);

await client.disconnect();
