// Step 4: issue mock RLUSD and make it escrowable
//   1. create the issuer account
//   2. set flags on the issuer
//        - DefaultRipple         … lets the token move between holders through the issuer (standard for issuers)
//        - AllowTrustLineLocking … allows this token to be put into escrow (added by XLS-85)
//      Note: set the flags BEFORE any trust line is created
//   3. donor and victim open trust lines to the issuer (= permission to hold this token)
//      victim must have one too, or releasing the escrow will fail
//   4. issuer issues 1,000 mock RLUSD to donor
//   Bonus: check whether the real Testnet RLUSD issuer allows escrow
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

// --- 1. Issuer account ---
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

// --- 2. Issuer flags ---
for (const [label, flag] of [
  ["DefaultRipple", AccountSetAsfFlags.asfDefaultRipple],
  ["AllowTrustLineLocking", AccountSetAsfFlags.asfAllowTrustLineLocking],
] as const) {
  const tx: AccountSet = { TransactionType: "AccountSet", Account: issuer.address, SetFlag: flag };
  assertSuccess(await client.submitAndWait(tx, { wallet: issuer, autofill: true }), `AccountSet ${label}`);
}

// --- 3. Trust lines ---
for (const [label, w] of [["donor", donor], ["victim", victim]] as const) {
  const tx: TrustSet = {
    TransactionType: "TrustSet",
    Account: w.address,
    LimitAmount: tokenAmount(issuer.address, "1000000"), // willing to hold up to 1,000,000
  };
  assertSuccess(await client.submitAndWait(tx, { wallet: w, autofill: true }), `TrustSet ${label}`);
}

// --- 4. Issue to donor ---
const issue: Payment = {
  TransactionType: "Payment",
  Account: issuer.address,
  Destination: donor.address,
  Amount: tokenAmount(issuer.address, "1000"),
};
assertSuccess(await client.submitAndWait(issue, { wallet: issuer, autofill: true }), "Payment（発行）");
console.log(`donor の模擬RLUSD残高: ${await tokenBalance(client, donor.address, issuer.address)}`);

// --- Bonus: can real Testnet RLUSD be escrowed? ---
try {
  const info = await client.request({ command: "account_info", account: TESTNET_RLUSD_ISSUER });
  // lsfAllowTrustLineLocking = 0x40000000 (bit in the account Flags)
  const allowed = (info.result.account_data.Flags & 0x40000000) !== 0;
  console.log(
    `\nTestnet RLUSD (${RLUSD_CURRENCY.slice(0, 10)}… / ${TESTNET_RLUSD_ISSUER}) のエスクロー許可: ${allowed ? "あり" : "なし"}`,
  );
} catch (e) {
  console.log("\nTestnet RLUSD 発行者の情報を取得できませんでした:", (e as Error).message);
}

await client.disconnect();
