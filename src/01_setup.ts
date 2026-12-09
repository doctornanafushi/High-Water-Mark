// ステップ1：Testnetのフォーセットでテスト用の口座を3つ作り、.wallets.json に保存する
//   donor     … お金を出す側（あとで「国のプログラム口座」になる役）
//   victim    … 被災者
//   municipal … 自治体（秘密の値を持ち、確認後に受け取りを実行する役）
import { connect, saveWallets } from "./common.js";

const client = await connect();
console.log("Testnetに接続しました。フォーセットから口座を作成中…（1口座あたり数秒）");

const names = ["donor", "victim", "municipal"] as const;
const wallets: Record<string, import("xrpl").Wallet> = {};
for (const name of names) {
  const { wallet, balance } = await client.fundWallet();
  wallets[name] = wallet;
  console.log(`${name.padEnd(10)} ${wallet.address}  残高: ${balance} XRP`);
}

saveWallets(wallets);
console.log("\n.wallets.json に保存しました（Testnet専用の鍵です。gitにコミットしないこと）");
await client.disconnect();
