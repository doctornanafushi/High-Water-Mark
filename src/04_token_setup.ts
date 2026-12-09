// ステップ4：模擬RLUSDを発行して、エスクローできる状態にする
//   1. 発行者口座 issuer を作る
//   2. issuer にフラグを立てる
//        - DefaultRipple         … 発行者経由でトークンを人から人へ動かせるようにする（発行者の標準設定）
//        - AllowTrustLineLocking … このトークンをエスクローに入れることを許可する（XLS-85で追加）
//      ※ フラグはトラストラインを作る「前」に立てること
//   3. donor と victim が issuer へのトラストライン（＝このトークンを受け取る枠）を張る
//      victim も先に張っておかないと、エスクローの受け取り時に失敗する
//   4. issuer が donor に 1,000 模擬RLUSD を発行する
//   おまけ：本物のTestnet RLUSDの発行者がエスクローを許可しているかを確認する
import {
  AccountSetAsfFlags,
  type AccountSet,
  type TrustSet,
  type Payment,
  type Wallet,
} from "xrpl";
import { connect, loadWallet, addWallets, hasWallet, assertSuccess } from "./common.js";
import { RLUSD_CURRENCY, TESTNET_RLUSD_ISSUER, tokenAmount, tokenBalance } from "./token.js";

const client = await connect();

// --- 1. 発行者口座 ---
let issuer: Wallet;
if (hasWallet("issuer")) {
  issuer = loadWallet("issuer");
  console.log(`既存の issuer を使います: ${issuer.address}`);
} else {
  issuer = (await client.fundWallet()).wallet;
  addWallets({ issuer });
  console.log(`issuer を作成しました: ${issuer.address}`);
}
const donor = loadWallet("donor");
const victim = loadWallet("victim");

// --- 2. 発行者のフラグ ---
for (const [label, flag] of [
  ["DefaultRipple", AccountSetAsfFlags.asfDefaultRipple],
  ["AllowTrustLineLocking", AccountSetAsfFlags.asfAllowTrustLineLocking],
] as const) {
  const tx: AccountSet = { TransactionType: "AccountSet", Account: issuer.address, SetFlag: flag };
  assertSuccess(await client.submitAndWait(tx, { wallet: issuer, autofill: true }), `AccountSet ${label}`);
}

// --- 3. トラストライン ---
for (const [label, w] of [["donor", donor], ["victim", victim]] as const) {
  const tx: TrustSet = {
    TransactionType: "TrustSet",
    Account: w.address,
    LimitAmount: tokenAmount(issuer.address, "1000000"), // 最大100万まで受け取ってよい、という意味
  };
  assertSuccess(await client.submitAndWait(tx, { wallet: w, autofill: true }), `TrustSet ${label}`);
}

// --- 4. donor に発行 ---
const issue: Payment = {
  TransactionType: "Payment",
  Account: issuer.address,
  Destination: donor.address,
  Amount: tokenAmount(issuer.address, "1000"),
};
assertSuccess(await client.submitAndWait(issue, { wallet: issuer, autofill: true }), "Payment（発行）");
console.log(`donor の模擬RLUSD残高: ${await tokenBalance(client, donor.address, issuer.address)}`);

// --- おまけ：本物のTestnet RLUSDはエスクローできるか？ ---
try {
  const info = await client.request({ command: "account_info", account: TESTNET_RLUSD_ISSUER });
  // lsfAllowTrustLineLocking = 0x40000000（口座のFlagsのビット）
  const allowed = (info.result.account_data.Flags & 0x40000000) !== 0;
  console.log(
    `\nTestnet RLUSD (${RLUSD_CURRENCY.slice(0, 10)}… / ${TESTNET_RLUSD_ISSUER}) のエスクロー許可: ${allowed ? "あり" : "なし"}`,
  );
} catch (e) {
  console.log("\nTestnet RLUSD 発行者の情報を取得できませんでした:", (e as Error).message);
}

await client.disconnect();
