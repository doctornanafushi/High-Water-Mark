// ステップ6：国のプログラム口座（マルチシグ）を作る
//
//   program … 国の拠出金を入れておく口座。エスクローの作成元になる
//   署名者  … donor（国の担当者）と municipal（自治体）。2人そろわないと送金できない
//
//   1. program を作る
//   2. 模擬RLUSDのトラストラインを張る（マスターキーが使えるうちに）
//   3. SignerListSet で署名者と必要な署名数（2）を登録する
//   4. 発行者が program に 500 模擬RLUSD を入れる（＝国からの拠出）
//   5. マスターキーを無効化する → 以後、program の鍵だけでは何もできない
//
// ※ 一度マスターキーを無効化すると元に戻すにはマルチシグが必要。やり直したいときは
//    .wallets.json から "program" の行を消して再実行すれば、新しい口座が作られる
import {
  AccountSetAsfFlags,
  type AccountSet,
  type SignerListSet,
  type TrustSet,
  type Payment,
} from "xrpl";
import { connect, loadWallet, addWallets, hasWallet, assertSuccess } from "./common.js";
import { tokenAmount, tokenBalance } from "./token.js";

const client = await connect();
if (hasWallet("program")) {
  console.log("program はすでに作成済みです。作り直す場合は .wallets.json から program を消してください");
  await client.disconnect();
  process.exit(0);
}

const issuer = loadWallet("issuer");
const donor = loadWallet("donor");
const municipal = loadWallet("municipal");

// --- 1. プログラム口座 ---
const program = (await client.fundWallet()).wallet;
addWallets({ program });
console.log(`program（国のプログラム口座）: ${program.address}`);

// --- 2. トラストライン ---
const trust: TrustSet = {
  TransactionType: "TrustSet",
  Account: program.address,
  LimitAmount: tokenAmount(issuer.address, "1000000"),
};
assertSuccess(await client.submitAndWait(trust, { wallet: program, autofill: true }), "TrustSet program");

// --- 3. 署名者の登録 ---
const signerList: SignerListSet = {
  TransactionType: "SignerListSet",
  Account: program.address,
  SignerQuorum: 2, // 必要な重みの合計。各署名者の重みは1なので「2人とも必要」
  SignerEntries: [
    { SignerEntry: { Account: donor.address, SignerWeight: 1 } },
    { SignerEntry: { Account: municipal.address, SignerWeight: 1 } },
  ],
};
assertSuccess(await client.submitAndWait(signerList, { wallet: program, autofill: true }), "SignerListSet");

// --- 4. 国からの拠出（ここでは発行者から直接入れる）---
const fund: Payment = {
  TransactionType: "Payment",
  Account: issuer.address,
  Destination: program.address,
  Amount: tokenAmount(issuer.address, "500"),
};
assertSuccess(await client.submitAndWait(fund, { wallet: issuer, autofill: true }), "Payment（拠出）");
console.log(`program の模擬RLUSD残高: ${await tokenBalance(client, program.address, issuer.address)}`);

// --- 5. マスターキー無効化 ---
const disable: AccountSet = {
  TransactionType: "AccountSet",
  Account: program.address,
  SetFlag: AccountSetAsfFlags.asfDisableMaster,
};
assertSuccess(await client.submitAndWait(disable, { wallet: program, autofill: true }), "AccountSet DisableMaster");
console.log("\nprogram のマスターキーを無効化しました。以後は donor と municipal の2人の署名が必要です");

await client.disconnect();
