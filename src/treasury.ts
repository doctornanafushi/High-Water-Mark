// Set up the treasury account for real Testnet RLUSD (.treasury.json)
//
//   npm run treasury                 … create a new treasury (or show its balance if it exists)
//   IMPORT_DONOR=1 npm run treasury  … use the current donor account in .wallets.json as the treasury
//
// 1. open a Testnet RLUSD trust line on the treasury
// 2. get 100 RLUSD from tryrlusd.com to the printed address (or send it there)
// 3. RLUSD_MODE=real npm run demo funds the 4 programs from this account
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { Wallet, type TrustSet } from "xrpl";
import { connect, assertSuccess } from "./common.js";
import { TESTNET_RLUSD_ISSUER, RLUSD_CURRENCY, TREASURY_FILE, loadTreasury, tokenAmount, tokenBalance } from "./token.js";
import { loadPrograms } from "./rules/engine.js";

process.env.RLUSD_MODE = "real";
const client = await connect();

let treasury = loadTreasury();
if (!treasury) {
  if (process.env.IMPORT_DONOR && existsSync(".wallets.json")) {
    treasury = Wallet.fromSeed(JSON.parse(readFileSync(".wallets.json", "utf8")).donor);
    console.log("今の donor 口座を受け皿として使います");
  } else {
    treasury = (await client.fundWallet()).wallet;
    console.log("受け皿口座を新しく作りました");
  }
  writeFileSync(TREASURY_FILE, JSON.stringify({ address: treasury.address, seed: treasury.seed }, null, 2));
}

const lines = await client.getBalances(treasury.address);
if (!lines.some((b) => b.currency === RLUSD_CURRENCY && b.issuer === TESTNET_RLUSD_ISSUER)) {
  const tx: TrustSet = { TransactionType: "TrustSet", Account: treasury.address, LimitAmount: tokenAmount(TESTNET_RLUSD_ISSUER, "1000000") };
  assertSuccess(await client.submitAndWait(tx, { wallet: treasury, autofill: true }), "TrustSet（Testnet RLUSD）");
}

const need = loadPrograms().reduce((s, p) => s + p.pool, 0);
const have = Number(await tokenBalance(client, treasury.address, TESTNET_RLUSD_ISSUER));
console.log(`\n受け皿口座: ${treasury.address}`);
console.log(`RLUSD残高: ${have} / デモに必要: ${need}（4つのプールの合計。AMOUNT_SCALE で縮小済み）`);
console.log(have >= need ? "→ 準備OK。RLUSD_MODE=real npm run demo を実行できます" : "→ tryrlusd.com でこのアドレスにRLUSDを入れてください");
await client.disconnect();
