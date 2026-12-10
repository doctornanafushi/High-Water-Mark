// Step 6: create the national program account (multisig)
//
//   program … holds the national funds; it is the creator of every escrow
//   signers … donor (national officer) and municipal; both must sign to move funds
//
//   1. create program
//   2. open the mock RLUSD trust line (while the master key still works)
//   3. register the signers and the required quorum (2) with SignerListSet
//   4. the issuer sends 500 mock RLUSD to program (= the national contribution)
//   5. disable the master key → from now on program's own key can do nothing
//
// Note: once the master key is disabled, undoing it needs the multisig. To start over,
//    delete the "program" entry from .wallets.json and rerun; a new account is created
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

// --- 1. Program account ---
const program = (await client.fundWallet()).wallet;
addWallets({ program });
console.log(`program（国のプログラム口座）: ${program.address}`);

// --- 2. Trust line ---
const trust: TrustSet = {
  TransactionType: "TrustSet",
  Account: program.address,
  LimitAmount: tokenAmount(issuer.address, "1000000"),
};
assertSuccess(await client.submitAndWait(trust, { wallet: program, autofill: true }), "TrustSet program");

// --- 3. Register signers ---
const signerList: SignerListSet = {
  TransactionType: "SignerListSet",
  Account: program.address,
  SignerQuorum: 2, // required total weight; each signer has weight 1, so both are needed
  SignerEntries: [
    { SignerEntry: { Account: donor.address, SignerWeight: 1 } },
    { SignerEntry: { Account: municipal.address, SignerWeight: 1 } },
  ],
};
assertSuccess(await client.submitAndWait(signerList, { wallet: program, autofill: true }), "SignerListSet");

// --- 4. National contribution (sent directly from the issuer here) ---
const fund: Payment = {
  TransactionType: "Payment",
  Account: issuer.address,
  Destination: program.address,
  Amount: tokenAmount(issuer.address, "500"),
};
assertSuccess(await client.submitAndWait(fund, { wallet: issuer, autofill: true }), "Payment（拠出）");
console.log(`program の模擬RLUSD残高: ${await tokenBalance(client, program.address, issuer.address)}`);

// --- 5. Disable the master key ---
const disable: AccountSet = {
  TransactionType: "AccountSet",
  Account: program.address,
  SetFlag: AccountSetAsfFlags.asfDisableMaster,
};
assertSuccess(await client.submitAndWait(disable, { wallet: program, autofill: true }), "AccountSet DisableMaster");
console.log("\nprogram のマスターキーを無効化しました。以後は donor と municipal の2人の署名が必要です");

await client.disconnect();
