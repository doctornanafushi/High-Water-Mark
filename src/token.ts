// Token (RLUSD) settings for the escrows
//
// An XRPL token is identified by (currency code, issuer address).
// Two modes:
//   RLUSD_MODE=real … real Testnet RLUSD (Ripple's issuer). The issuer enables Allow Trust Line Locking,
//                       so it can be escrowed. Funds come from tryrlusd.com (100 RLUSD/day) into the treasury (.treasury.json)
//   otherwise (default) … mock RLUSD: we create our own issuer and issue a token with the same currency code (for Docker, no API keys)
import { readFileSync, existsSync } from "node:fs";
import { Wallet, type Client } from "xrpl";

// "RLUSD" is 5 characters, so XRPL represents it as 40 hex digits
export const RLUSD_CURRENCY = "524C555344000000000000000000000000000000";

// Testnet RLUSD issuer (after the 2026-11-25 Testnet reset; from tryrlusd.com / XRPL Tech Primer)
export const TESTNET_RLUSD_ISSUER = "rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG";

export const isRealRlusd = () => process.env.RLUSD_MODE === "real";

// the RLUSD issuer address in use
export function rlusdIssuer(): string {
  if (isRealRlusd()) return TESTNET_RLUSD_ISSUER;
  if (!existsSync(".wallets.json")) throw new Error("先に口座を作成してください");
  const seed = JSON.parse(readFileSync(".wallets.json", "utf8")).issuer;
  if (!seed) throw new Error("模擬RLUSDの発行者（issuer）がまだありません");
  return Wallet.fromSeed(seed).address;
}

// the treasury that funds real-RLUSD runs; kept in its own file so rebuilding .wallets.json does not lose it
const TREASURY_FILE = ".treasury.json";
export function loadTreasury(): Wallet | null {
  if (!existsSync(TREASURY_FILE)) return null;
  return Wallet.fromSeed(JSON.parse(readFileSync(TREASURY_FILE, "utf8")).seed);
}
export { TREASURY_FILE };

export function tokenAmount(issuer: string, value: string) {
  return { currency: RLUSD_CURRENCY, issuer, value };
}

// an account's RLUSD balance for the given issuer
export async function tokenBalance(client: Client, address: string, issuer: string): Promise<string> {
  const lines = await client.getBalances(address);
  const line = lines.find((b) => b.currency === RLUSD_CURRENCY && b.issuer === issuer);
  return line?.value ?? "0";
}
