// Keeper core (used by both 12_keeper.ts and the dashboard)
//   For unclaimed escrows past CancelAfter, send EscrowCancel to return the funds to the creator
import type { Client, EscrowCancel, Wallet } from "xrpl";
import { resultCode } from "./credential.js";
import { loadEscrows, upsertEscrow } from "./escrow-store.js";

export async function escrowExists(client: Client, owner: string, seq: number) {
  try {
    await client.request({ command: "ledger_entry", escrow: { owner, seq }, ledger_index: "validated" });
    return true;
  } catch (e) {
    if (String((e as Error).message).includes("entryNotFound")) return false;
    throw e;
  }
}

export async function ledgerTime(client: Client): Promise<number> {
  const ledger = await client.request({ command: "ledger", ledger_index: "validated" });
  return ledger.result.ledger.close_time;
}

export interface KeeperLog { id: string; action: "returned" | "waiting" | "gone" | "failed"; detail: string; tx?: string }

export async function runKeeper(client: Client, keeper: Wallet): Promise<KeeperLog[]> {
  const now = await ledgerTime(client);
  const logs: KeeperLog[] = [];
  for (const e of loadEscrows().filter((x) => x.status === "pending")) {
    if (!(await escrowExists(client, e.owner, e.sequence))) {
      upsertEscrow({ ...e, status: "claimed" });
      logs.push({ id: e.id, action: "gone", detail: "チェーン上にない（受け取り済み）→ 記録を更新" });
      continue;
    }
    const left = e.cancelAfter - now;
    if (left > 0) {
      logs.push({ id: e.id, action: "waiting", detail: `${e.claimId} ${e.kind} ${e.amount} RLUSD 期限まであと ${left} 秒` });
      continue;
    }
    const tx: EscrowCancel = { TransactionType: "EscrowCancel", Account: keeper.address, Owner: e.owner, OfferSequence: e.sequence };
    const r = await client.submitAndWait(tx, { wallet: keeper, autofill: true });
    const code = resultCode(r);
    if (code === "tesSUCCESS") {
      upsertEscrow({ ...e, status: "returned", closeTx: r.result.hash });
      logs.push({ id: e.id, action: "returned", detail: `${e.claimId} ${e.kind} ${e.amount} RLUSD → ${e.program} に返還`, tx: r.result.hash });
    } else {
      logs.push({ id: e.id, action: "failed", detail: code, tx: r.result.hash });
    }
  }
  return logs;
}
