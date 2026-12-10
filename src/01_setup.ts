// Step 1: create 3 test accounts from the Testnet faucet and save them to .wallets.json
//   donor     … provides the funds (later plays the national program account)
//   victim    … the disaster victim
//   municipal … the municipality (holds the escrow secrets and releases funds after verification)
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
