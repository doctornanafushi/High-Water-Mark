// エスクローに使うトークン（RLUSD）の設定
//
// XRPLのトークンは「通貨コード ＋ 発行者アドレス」の組で区別される。
// 2つのモードがある：
//   RLUSD_MODE=real … 本物のTestnet RLUSD（Rippleの発行者）。発行者は Allow Trust Line Locking を有効にしているので
//                       エスクローできる。資金は tryrlusd.com（1日100 RLUSD）で受け皿口座（.treasury.json）に入れる
//   それ以外（既定）  … 模擬RLUSD。自分で発行者口座を作って同じ通貨コードのトークンを発行する（Docker用・APIキー不要）
import { readFileSync, existsSync } from "node:fs";
import { Wallet, type Client } from "xrpl";

// "RLUSD" は5文字なので、XRPLでは40桁のhexで表す
export const RLUSD_CURRENCY = "524C555344000000000000000000000000000000";

// Testnet RLUSD の発行者（2026-11-25 の Testnet リセット後。tryrlusd.com / XRPL Tech Primer より）
export const TESTNET_RLUSD_ISSUER = "rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG";

export const isRealRlusd = () => process.env.RLUSD_MODE === "real";

// 使う RLUSD の発行者アドレス
export function rlusdIssuer(): string {
  if (isRealRlusd()) return TESTNET_RLUSD_ISSUER;
  if (!existsSync(".wallets.json")) throw new Error("先に口座を作成してください");
  const seed = JSON.parse(readFileSync(".wallets.json", "utf8")).issuer;
  if (!seed) throw new Error("模擬RLUSDの発行者（issuer）がまだありません");
  return Wallet.fromSeed(seed).address;
}

// 本物の RLUSD モードで資金を出す受け皿口座。デモで .wallets.json を作り直しても消えないよう別ファイルにする
const TREASURY_FILE = ".treasury.json";
export function loadTreasury(): Wallet | null {
  if (!existsSync(TREASURY_FILE)) return null;
  return Wallet.fromSeed(JSON.parse(readFileSync(TREASURY_FILE, "utf8")).seed);
}
export { TREASURY_FILE };

export function tokenAmount(issuer: string, value: string) {
  return { currency: RLUSD_CURRENCY, issuer, value };
}

// ある口座が持っている、指定した発行者のRLUSDの残高
export async function tokenBalance(client: Client, address: string, issuer: string): Promise<string> {
  const lines = await client.getBalances(address);
  const line = lines.find((b) => b.currency === RLUSD_CURRENCY && b.issuer === issuer);
  return line?.value ?? "0";
}
