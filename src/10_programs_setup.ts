// ステップ10：4つのプログラム口座（国・県・市・海外NGO）と、2人目の被災者口座を用意する
//   各プログラム口座：
//     - 模擬RLUSDのトラストライン
//     - マルチシグ（そのドナーの署名者 ＋ 自治体）、2人そろわないと動かない
//     - data/programs.json の pool の額を拠出
//     - マスターキーを無効化
//   victim2：2人目の被災者（申請Bの MOCK-0003 用）。トラストラインを張る
//
// 作成済みの口座は飛ばすので、何度実行しても大丈夫
import {
  AccountSetAsfFlags,
  type AccountSet,
  type SignerListSet,
  type TrustSet,
  type Payment,
  type Wallet,
} from "xrpl";
import { connect, loadWallet, addWallets, hasWallet, assertSuccess, sleep } from "./common.js";
import { tokenAmount, tokenBalance, rlusdIssuer, isRealRlusd, loadTreasury } from "./token.js";
import { loadPrograms } from "./rules/engine.js";

const client = await connect();
const issuer = { address: rlusdIssuer() };
// 拠出の出どころ：本物のRLUSDなら受け皿口座、模擬なら自分の発行者
const funder = isRealRlusd() ? loadTreasury() : loadWallet("issuer");
if (!funder) throw new Error("受け皿口座がありません。npm run treasury を実行してください");
const municipal = loadWallet("municipal");
console.log(`RLUSD: ${isRealRlusd() ? "本物のTestnet RLUSD" : "模擬RLUSD"}（発行者 ${issuer.address}）`);

async function ensureWallet(name: string): Promise<{ wallet: Wallet; created: boolean }> {
  if (hasWallet(name)) return { wallet: loadWallet(name), created: false };
  const { wallet } = await client.fundWallet();
  addWallets({ [name]: wallet });
  console.log(`  ${name} を作成: ${wallet.address}`);
  await sleep(1500); // フォーセットに優しく
  return { wallet, created: true };
}

async function trust(w: Wallet, label: string) {
  const tx: TrustSet = { TransactionType: "TrustSet", Account: w.address, LimitAmount: tokenAmount(issuer.address, "1000000") };
  assertSuccess(await client.submitAndWait(tx, { wallet: w, autofill: true }), `TrustSet ${label}`);
}

// --- 被災者A（本物のRLUSDモードでは 04 を飛ばすので、ここでトラストラインを張る）---
if (isRealRlusd()) {
  const v = loadWallet("victim");
  const lines = await client.getBalances(v.address);
  if (!lines.some((b) => b.issuer === issuer.address)) await trust(v, "victim");
}

// --- 2人目の被災者 ---
console.log("被災者口座");
const v2 = await ensureWallet("victim2");
if (v2.created) await trust(v2.wallet, "victim2");

// --- プログラム口座 ---
for (const p of loadPrograms()) {
  console.log(`\n${p.name}`);
  const signer = (await ensureWallet(p.signer)).wallet;
  const progName = `program_${p.key}`;
  if (hasWallet(progName)) {
    console.log(`  ${progName} は作成済み。残高 ${await tokenBalance(client, loadWallet(progName).address, issuer.address)} RLUSD`);
    continue;
  }
  const prog = (await ensureWallet(progName)).wallet;
  await trust(prog, progName);

  const sl: SignerListSet = {
    TransactionType: "SignerListSet",
    Account: prog.address,
    SignerQuorum: 2,
    SignerEntries: [
      { SignerEntry: { Account: signer.address, SignerWeight: 1 } },
      { SignerEntry: { Account: municipal.address, SignerWeight: 1 } },
    ],
  };
  assertSuccess(await client.submitAndWait(sl, { wallet: prog, autofill: true }), "SignerListSet");

  const fund: Payment = {
    TransactionType: "Payment",
    Account: funder.address,
    Destination: prog.address,
    Amount: tokenAmount(issuer.address, String(p.pool)),
  };
  assertSuccess(await client.submitAndWait(fund, { wallet: funder, autofill: true }), `拠出 ${p.pool} RLUSD`);

  const dis: AccountSet = { TransactionType: "AccountSet", Account: prog.address, SetFlag: AccountSetAsfFlags.asfDisableMaster };
  assertSuccess(await client.submitAndWait(dis, { wallet: prog, autofill: true }), "マスターキー無効化");
}

console.log("\n準備完了");
await client.disconnect();
