// Step 10: set up the 4 program accounts (national, prefecture, city, international NGO) and a second victim account
//   Each program account:
//     - an RLUSD trust line
//     - multisig (that donor's signer + the municipality); nothing moves without both
//     - funded with the pool amount from data/programs.json
//     - master key disabled (the same transaction's Memo records the hash of this program's rules)
//   victim2: the second victim (claim B, MOCK-0003). Opens a trust line
//
// Accounts that already exist are skipped, so this is safe to rerun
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
import { loadPrograms, ruleHash, RULES_MEMO_TYPE } from "./rules/engine.js";
import { convertStringToHex } from "xrpl";

const client = await connect();
const issuer = { address: rlusdIssuer() };
// source of funds: the treasury for real RLUSD, our own issuer for mock RLUSD
const funder = isRealRlusd() ? loadTreasury() : loadWallet("issuer");
if (!funder) throw new Error("受け皿口座がありません。npm run treasury を実行してください");
const municipal = loadWallet("municipal");
console.log(`RLUSD: ${isRealRlusd() ? "本物のTestnet RLUSD" : "模擬RLUSD"}（発行者 ${issuer.address}）`);

async function ensureWallet(name: string): Promise<{ wallet: Wallet; created: boolean }> {
  if (hasWallet(name)) return { wallet: loadWallet(name), created: false };
  const { wallet } = await client.fundWallet();
  addWallets({ [name]: wallet });
  console.log(`  ${name} を作成: ${wallet.address}`);
  await sleep(1500); // be gentle with the faucet
  return { wallet, created: true };
}

async function trust(w: Wallet, label: string) {
  const tx: TrustSet = { TransactionType: "TrustSet", Account: w.address, LimitAmount: tokenAmount(issuer.address, "1000000") };
  assertSuccess(await client.submitAndWait(tx, { wallet: w, autofill: true }), `TrustSet ${label}`);
}

// --- Victim A (real-RLUSD mode skips step 04, so open the trust line here) ---
if (isRealRlusd()) {
  const v = loadWallet("victim");
  const lines = await client.getBalances(v.address);
  if (!lines.some((b) => b.issuer === issuer.address)) await trust(v, "victim");
}

// --- Second victim ---
console.log("被災者口座");
const v2 = await ensureWallet("victim2");
if (v2.created) await trust(v2.wallet, "victim2");

// --- Program accounts ---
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

  // Record the rules hash in the last transaction, the one that disables the master key
  //   → anyone can check that the rules have not changed since this account went live
  const hash = ruleHash(p);
  const dis: AccountSet = {
    TransactionType: "AccountSet",
    Account: prog.address,
    SetFlag: AccountSetAsfFlags.asfDisableMaster,
    Memos: [{ Memo: {
      MemoType: convertStringToHex(RULES_MEMO_TYPE),
      MemoData: convertStringToHex(JSON.stringify({ program: p.key, sha256: hash })),
    } }],
  };
  assertSuccess(await client.submitAndWait(dis, { wallet: prog, autofill: true }), `マスターキー無効化 ＋ ルールのハッシュ ${hash.slice(0, 12)}…`);
}

console.log("\n準備完了");
await client.disconnect();
