// Record of created escrows (contains the secrets = Fulfillments, so only the municipality holds this file)
//   Saved to data/escrows.json, which is in .gitignore (never publish it)
//   Used by the remaining payout, the keeper (expiry returns) and the dashboard
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export interface EscrowRecord {
  id: string;            // "<program>:<sequence>"
  program: string;       // national / prefecture / city / ngo
  owner: string;         // program account address (the escrow creator)
  sequence: number;      // Sequence of the EscrowCreate
  destination: string;   // victim's account
  claimId: string;       // claim ID (mock digital ID)
  kind: "advance" | "remaining"; // advance / remaining
  category: string;
  amount: number;
  condition: string;
  fulfillment: string;   // the secret (never publish)
  cancelAfter: number;   // XRPL time
  status: "pending" | "claimed" | "returned";
  createTx: string;
  closeTx?: string;
}

const FILE = "data/escrows.json";

export function loadEscrows(): EscrowRecord[] {
  return existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [];
}

export function saveEscrows(list: EscrowRecord[]) {
  writeFileSync(FILE, JSON.stringify(list, null, 2));
}

export function upsertEscrow(rec: EscrowRecord) {
  const list = loadEscrows().filter((e) => e.id !== rec.id);
  list.push(rec);
  saveEscrows(list);
}
