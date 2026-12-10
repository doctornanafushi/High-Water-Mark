// Check that the transaction hashes in docs/evidence.json really exist on Testnet
//   npm run verify-evidence
import { readFileSync } from "node:fs";
import { connect, EXPLORER } from "./common.js";

type Item = { step: string; expect: string; hash: string };
const { transactions } = JSON.parse(readFileSync("docs/evidence.json", "utf8")) as { transactions: Item[] };

const client = await connect();
let bad = 0;
for (const t of transactions) {
  try {
    const r: any = await client.request({ command: "tx", transaction: t.hash } as any);
    const type = r.result.tx_json?.TransactionType ?? r.result.TransactionType;
    const code = r.result.meta?.TransactionResult;
    const ok = type === t.expect && code === "tesSUCCESS";
    if (!ok) bad++;
    console.log(`${ok ? "OK " : "NG "} ${type} ${code}  ${t.step}`);
  } catch (e: any) {
    bad++;
    console.log(`NG  見つからない (${e?.data?.error ?? e.message})  ${t.step}\n    ${EXPLORER}${t.hash}`);
  }
}
await client.disconnect();
console.log(bad === 0 ? "\nすべて確認できました" : `\n${bad} 件に問題があります（ハッシュの読み取り違いの可能性）`);
process.exit(bad === 0 ? 0 : 1);
