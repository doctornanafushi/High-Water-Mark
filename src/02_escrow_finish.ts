// Step 2: the "claim → identity check → release" flow
//   1. donor creates an escrow to victim with a secret condition and a deadline
//   2. (identity verified) municipal reveals the secret and submits EscrowFinish
//   3. the funds arrive at victim
import { xrpToDrops, type EscrowCreate, type EscrowFinish } from "xrpl";
import { connect, loadWallet, rippleTimeAfter, assertSuccess } from "./common.js";
import { makeCondition } from "./condition.js";

const client = await connect();
const donor = loadWallet("donor");
const victim = loadWallet("victim");
const municipal = loadWallet("municipal");

const cc = makeCondition(); // In production the municipality keeps this preimage in secure storage

// --- 1. Create the escrow ---
const create: EscrowCreate = {
  TransactionType: "EscrowCreate",
  Account: donor.address,
  Destination: victim.address,     // only this account can receive the funds (cannot be changed later)
  Amount: xrpToDrops("10"),        // 10 XRP (in drops: 1 XRP = 1,000,000 drops)
  Condition: cc.condition,         // hash of the secret
  CancelAfter: rippleTimeAfter(600), // expires in 10 minutes
};
const prepared = await client.autofill(create);
const escrowSequence = prepared.Sequence!; // used later to identify the escrow
const createRes = await client.submitAndWait(prepared, { wallet: donor });
assertSuccess(createRes, "EscrowCreate");

const before = await client.getXrpBalance(victim.address);
console.log(`victim の残高（受け取り前）: ${before} XRP`);

// --- 2. Release (identity check assumed done) ---
// Anyone may submit EscrowFinish, but the funds always go to the Destination (victim)
const finish: EscrowFinish = {
  TransactionType: "EscrowFinish",
  Account: municipal.address,
  Owner: donor.address,          // the account that created the escrow
  OfferSequence: escrowSequence, // Sequence of the EscrowCreate
  Condition: cc.condition,
  Fulfillment: cc.fulfillment,   // the secret (revealed on-chain by this transaction)
};
// EscrowFinish with a fulfillment costs a slightly higher fee; autofill computes it
const finishRes = await client.submitAndWait(finish, { wallet: municipal, autofill: true });
assertSuccess(finishRes, "EscrowFinish");

const after = await client.getXrpBalance(victim.address);
console.log(`victim の残高（受け取り後）: ${after} XRP`);

await client.disconnect();
