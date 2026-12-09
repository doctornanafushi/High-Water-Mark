// 作ったエスクローの記録（秘密の値 = Fulfillment を含むので、自治体だけが持つファイル）
//   data/escrows.json に保存。.gitignore 済み（絶対に公開しないこと）
//   後払い・キーパー（期限切れの返還）・ダッシュボードがこの記録を使う
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export interface EscrowRecord {
  id: string;            // "<program>:<sequence>"
  program: string;       // national / prefecture / city / ngo
  owner: string;         // プログラム口座のアドレス（エスクローの作成元）
  sequence: number;      // EscrowCreate の Sequence
  destination: string;   // 被災者の口座
  claimId: string;       // 申請ID（模擬デジタルID）
  kind: "advance" | "remaining"; // 先払い / 後払い
  category: string;
  amount: number;
  condition: string;
  fulfillment: string;   // 秘密の値（公開厳禁）
  cancelAfter: number;   // XRPL時刻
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
