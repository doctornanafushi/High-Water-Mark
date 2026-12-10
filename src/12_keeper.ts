// ステップ12：キーパー（期限切れエスクローの返還係）
//   data/escrows.json の「未請求（pending）」のエスクローを見て、
//     - 期限（CancelAfter）を過ぎたものに EscrowCancel を送る → 作成元のプログラム口座に返還
//     - チェーン上にもう無いもの（誰かが受け取った等）は記録を更新する
//   EscrowCancel は誰が送ってもお金は作成元にしか戻らないので、キーパーは誰が動かしてもよい
//   （ここでは自治体の口座で送る。ドナーや第三者のボットでも同じ）
//
//   npm run keeper            … 1回だけ確認
//   WATCH=1 npm run keeper    … 30秒ごとに確認し続ける（Ctrl+C で終了）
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
