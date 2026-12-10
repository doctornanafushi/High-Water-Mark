// Step 12: the keeper (returns expired escrows)
//   Looks at the unclaimed (pending) escrows in data/escrows.json and
//     - sends EscrowCancel for those past CancelAfter → funds return to the creating program account
//     - updates the record for those no longer on-chain (e.g. already released)
//   EscrowCancel can only return funds to the creator, whoever submits it, so anyone can run the keeper
//   (here it uses the municipality's account; a donor or a third-party bot works the same)
//
//   npm run keeper            … check once
//   WATCH=1 npm run keeper    … check every 30 s (Ctrl+C to stop)
import { connect, loadWallet, sleep, EXPLORER } from "./common.js";
import { tokenBalance , rlusdIssuer } from "./token.js";
import { loadPrograms } from "./rules/engine.js";
import { runKeeper } from "./keeper-lib.js";

const client = await connect();
const keeper = loadWallet("municipal");
const issuer = { address: rlusdIssuer() };

async function pools() {
  const parts = [];
  for (const p of loadPrograms()) {
    parts.push(`${p.key} ${await tokenBalance(client, loadWallet(`program_${p.key}`).address, issuer.address)}`);
  }
  return parts.join(" / ");
}

console.log(`プール残高: ${await pools()}`);
do {
  const logs = await runKeeper(client, keeper);
  console.log(`[${new Date().toLocaleTimeString()}] 未請求 ${logs.length} 件`);
  for (const l of logs) console.log(`  ${l.id}: ${l.detail}${l.tx ? `  ${EXPLORER}${l.tx}` : ""}`);
  if (process.env.WATCH) await sleep(30_000);
} while (process.env.WATCH);
console.log(`プール残高: ${await pools()}`);
await client.disconnect();
