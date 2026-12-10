// Step 3: the "unclaimed → expired → returned to the funder" flow
//   1. donor creates an escrow to victim with a short deadline (~1 minute)
//   2. try EscrowCancel before the deadline → fails (tecNO_PERMISSION)
//   3. wait for the deadline to pass
//   4. try EscrowFinish after the deadline → fails (even with the correct secret)
//   5. send EscrowCancel after the deadline → succeeds, the funds return to donor
//      Note: anyone may send EscrowCancel. Here a third party (municipal) sends it on purpose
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

// --- 1. Create an escrow with a short deadline ---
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

// --- 2. Cancelling before the deadline should fail ---
const early = await client.submitAndWait(cancel, { wallet: municipal, autofill: true });
console.log(`[期限前の EscrowCancel] 結果: ${resultCode(early)}（失敗するのが正しい）  ${EXPLORER}${early.result.hash}`);

// --- 3. Wait for the deadline ---
// XRPL checks deadlines against the close time of the previous ledger, so wait with some margin
const waitMs = (WAIT_SEC + 15) * 1000;
console.log(`期限が過ぎるまで ${waitMs / 1000} 秒待ちます…`);
await sleep(waitMs);

// --- 4. Releasing after the deadline should fail ---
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

// --- 5. Cancelling after the deadline succeeds and returns the funds to donor ---
assertSuccess(await client.submitAndWait(cancel, { wallet: municipal, autofill: true }), "EscrowCancel");
console.log(`donor の残高（返還後）: ${await client.getXrpBalance(donor.address)} XRP`);

await client.disconnect();
