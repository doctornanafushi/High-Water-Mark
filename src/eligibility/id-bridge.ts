// Mock digital-ID check (the ID bridge)
//
//   Claim: { ID, address written by the claimant, XRPL wallet to receive funds }
//   Checks:
//     1. the ID exists in the resident register
//     2. the claimed address matches the register (blocks claims with someone else's address)
//     3. the wallet is the one registered for this ID (blocks payment to someone else's wallet)
//     4. the registered address is in a zone the damage score marks as flooded
//   The register itself never goes on-chain (personal data). Only a hash of the check result does.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export interface Resident {
  id: string;
  name: string;
  address: string;
  cell: string;
  household: number;
  building: string; // wood_1f / wood_2f / rc_5f, etc.
  wallet: string | null; // registered XRPL wallet (a name from .wallets.json or an address)
}

export interface Claim {
  id: string;
  claimed_address: string;
  wallet: string; // address of the receiving wallet
}

export type IdResult =
  | { ok: true; resident: Resident; recordHash: string }
  | { ok: false; reason: string };

export function loadResidents(): Resident[] {
  return JSON.parse(readFileSync("data/residents.json", "utf8"));
}

// walletOf: turns the register's wallet field (a name like "victim") into an actual address
export function verifyIdentity(claim: Claim, residents: Resident[], walletOf: (w: string) => string | null): IdResult {
  const r = residents.find((x) => x.id === claim.id);
  if (!r) return { ok: false, reason: "IDが住民台帳にない" };
  if (r.address !== claim.claimed_address) return { ok: false, reason: "申請の住所が台帳と一致しない" };
  const registered = r.wallet ? walletOf(r.wallet) : null;
  if (!registered) return { ok: false, reason: "受け取り口座が未登録" };
  if (registered !== claim.wallet) return { ok: false, reason: "登録された口座と違う口座への振込を求めている" };
  // hash of the records used for the check (goes into the Credential URI; no personal data on-chain)
  const recordHash = createHash("sha256").update(`${r.id}|${r.address}|${r.cell}|${registered}`).digest("hex");
  return { ok: true, resident: r, recordHash };
}

// can this building be judged by flood depth alone? (wooden / prefab, 1–2 storeys)
export const simpleJudgeable = (building: string) => /^(wood|prefab)_[12]f$/.test(building);
