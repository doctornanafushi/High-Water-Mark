// Shared helpers: Testnet connection, saving/loading wallets, time conversion, etc.
import { Client, Wallet, isoTimeToRippleTime, type TxResponse } from "xrpl";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

// Testnet endpoints; if the first fails, try the next (override with comma-separated XRPL_URLS in .env)
export const TESTNET_URLS = (process.env.XRPL_URLS ?? "wss://s.altnet.rippletest.net:51233,wss://testnet.xrpl-labs.com")
  .split(",").map((s) => s.trim()).filter(Boolean);
export const TESTNET_URL = TESTNET_URLS[0];
export const EXPLORER = "https://testnet.xrpl.org/transactions/";
const WALLET_FILE = ".wallets.json"; // Test keys. Testnet only — never put real assets here

// servers sometimes stop responding briefly, so retry a few times while switching endpoints
export async function connect(rounds = 3): Promise<Client> {
  let lastErr: unknown;
  for (let round = 1; round <= rounds; round++) {
    for (const url of TESTNET_URLS) {
      const client = new Client(url, { connectionTimeout: 15_000 });
      try {
        await client.connect();
        if (round > 1 || url !== TESTNET_URLS[0]) console.log(`（${url} に接続しました）`);
        return client;
      } catch (e) {
        lastErr = e;
        console.log(`  ${url} に接続できませんでした（${round}回目）`);
        await client.disconnect().catch(() => {});
      }
    }
    await new Promise((r) => setTimeout(r, 5000 * round));
  }
  throw lastErr;
}

type SavedWallets = Record<string, string>; // name -> seed

export function saveWallets(wallets: Record<string, Wallet>) {
  const data: SavedWallets = {};
  for (const [name, w] of Object.entries(wallets)) data[name] = w.seed!;
  writeFileSync(WALLET_FILE, JSON.stringify(data, null, 2));
}

// add accounts to the existing .wallets.json (without overwriting)
export function addWallets(wallets: Record<string, Wallet>) {
  const data: SavedWallets = existsSync(WALLET_FILE) ? JSON.parse(readFileSync(WALLET_FILE, "utf8")) : {};
  for (const [name, w] of Object.entries(wallets)) data[name] = w.seed!;
  writeFileSync(WALLET_FILE, JSON.stringify(data, null, 2));
}

export function hasWallet(name: string): boolean {
  if (!existsSync(WALLET_FILE)) return false;
  return name in JSON.parse(readFileSync(WALLET_FILE, "utf8"));
}

export function loadWallet(name: string): Wallet {
  if (!existsSync(WALLET_FILE)) throw new Error("先に `npm run setup` を実行してください");
  const data: SavedWallets = JSON.parse(readFileSync(WALLET_FILE, "utf8"));
  if (!data[name]) throw new Error(`ウォレット ${name} が見つかりません`);
  return Wallet.fromSeed(data[name]);
}

// "sec seconds from now" in XRPL time (seconds since 2000-01-01)
export function rippleTimeAfter(sec: number): number {
  return isoTimeToRippleTime(new Date(Date.now() + sec * 1000).toISOString());
}

// check a transaction result; throw unless tesSUCCESS
export function assertSuccess(res: TxResponse, label: string) {
  const meta = res.result.meta;
  const code = typeof meta === "object" && meta ? meta.TransactionResult : "unknown";
  console.log(`[${label}] 結果: ${code}  ${EXPLORER}${res.result.hash}`);
  if (code !== "tesSUCCESS") throw new Error(`${label} が失敗しました: ${code}`);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
