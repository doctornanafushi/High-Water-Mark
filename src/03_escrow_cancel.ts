// ステップ3：「未請求 → 失効 → 拠出元に返還」の流れ
//   1. donor が victim 宛てのエスクローを、短い期限（約1分）で作る
//   2. 期限前に EscrowCancel を試す → 失敗する（tecNO_PERMISSION）
//   3. 期限が過ぎるのを待つ
//   4. 期限後に EscrowFinish を試す → 失敗する（正しい秘密を出しても受け取れない）
//   5. 期限後に EscrowCancel を送る → 成功し、お金が donor に戻る
//      ※ EscrowCancel は誰が送ってもよい。ここではあえて第三者の municipal が送る
import { xrpToDrops, type EscrowCreate, type EscrowCancel, type EscrowFinish, type TxResponse } from "xrpl";
import { connect, loadWallet, rippleTimeAfter, assertSuccess, sleep, EXPLORER } from "./common.js";
import { makeCondition } from "./condition.js";

const WAIT_SEC = 60;

const client = await connect();
const donor = loadWallet("donor");
const victim = loadWallet("victim");
const municipal = loadWallet("municipal");
const cc = makeCondition();

function resultCode(res: TxResponse): string {
  const meta = res.result.meta;
  return typeof meta === "object" && meta ? meta.TransactionResult : "unknown";
}

// --- 1. 短い期限のエスクローを作る ---
const create: EscrowCreate = {
  TransactionType: "EscrowCreate",
  Account: donor.address,
  Destination: victim.address,
  Amount: xrpToDrops("5"),
  Condition: cc.condition,
  CancelAfter: rippleTimeAfter(WAIT_SEC),
};
const prepared = await client.autofill(create);
const escrowSequence = prepared.Sequence!;
assertSuccess(await client.submitAndWait(prepared, { wallet: donor }), "EscrowCreate");
console.log(`donor の残高（ロック後）: ${await client.getXrpBalance(donor.address)} XRP`);

const cancel: EscrowCancel = {
  TransactionType: "EscrowCancel",
  Account: municipal.address,
  Owner: donor.address,
  OfferSequence: escrowSequence,
};

// --- 2. 期限前のキャンセルは失敗するはず ---
const early = await client.submitAndWait(cancel, { wallet: municipal, autofill: true });
console.log(`[期限前の EscrowCancel] 結果: ${resultCode(early)}（失敗するのが正しい）  ${EXPLORER}${early.result.hash}`);

// --- 3. 期限が過ぎるのを待つ ---
// XRPLは「直前に確定したレジャーの時刻」で期限を判定するので、少し余裕を持って待つ
const waitMs = (WAIT_SEC + 15) * 1000;
console.log(`期限が過ぎるまで ${waitMs / 1000} 秒待ちます…`);
await sleep(waitMs);

// --- 4. 期限後の受け取りは失敗するはず ---
const finish: EscrowFinish = {
  TransactionType: "EscrowFinish",
  Account: municipal.address,
  Owner: donor.address,
  OfferSequence: escrowSequence,
  Condition: cc.condition,
  Fulfillment: cc.fulfillment,
};
const late = await client.submitAndWait(finish, { wallet: municipal, autofill: true });
console.log(`[期限後の EscrowFinish] 結果: ${resultCode(late)}（失敗するのが正しい）  ${EXPLORER}${late.result.hash}`);

// --- 5. 期限後のキャンセルは成功し、donor に返る ---
assertSuccess(await client.submitAndWait(cancel, { wallet: municipal, autofill: true }), "EscrowCancel");
console.log(`donor の残高（返還後）: ${await client.getXrpBalance(donor.address)} XRP`);

await client.disconnect();
