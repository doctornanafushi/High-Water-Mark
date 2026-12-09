// エスクローに使うトークンの設定
//
// XRPLのトークンは「通貨コード ＋ 発行者アドレス」の組で区別される。
// 同じ "RLUSD" という通貨コードでも、発行者が違えば別物のトークンになる。
//
// このプロジェクトでは、自分で発行者口座を作って「模擬RLUSD」を発行する。
// 本物のTestnet RLUSDに切り替えるときは、issuer を下の TESTNET_RLUSD_ISSUER に変えるだけ
// （ただしRipple側の発行者がエスクローを許可しているかを 04 のスクリプトで確認すること）。
import type { Client } from "xrpl";

// "RLUSD" は5文字なので、XRPLでは40桁のhexで表す（3文字の通貨コードならそのまま書ける）
export const RLUSD_CURRENCY = "524C555344000000000000000000000000000000";

// Ripple公式ドキュメントに載っているTestnet RLUSDの発行者
export const TESTNET_RLUSD_ISSUER = "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV";

export function tokenAmount(issuer: string, value: string) {
  return { currency: RLUSD_CURRENCY, issuer, value };
}

// ある口座が持っている、指定した発行者のRLUSDの残高
export async function tokenBalance(client: Client, address: string, issuer: string): Promise<string> {
  const lines = await client.getBalances(address);
  const line = lines.find((b) => b.currency === RLUSD_CURRENCY && b.issuer === issuer);
  return line?.value ?? "0";
}
