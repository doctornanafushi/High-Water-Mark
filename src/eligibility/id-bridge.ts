// 模擬デジタルIDの照合（IDブリッジ）
//
//   申請：{ ID, 申請者が書いた住所, 受け取り用のXRPL口座 }
//   照合：
//     1. IDが住民台帳にあるか
//     2. 申請の住所が台帳の住所と一致するか（他人の住所での申請を防ぐ）
//     3. 受け取り口座がそのIDに登録された口座か（他人の口座への振込を防ぐ）
//     4. 台帳の住所が、被害スコアで浸水したゾーンにあるか
//   台帳そのものはチェーンに載せない（個人情報）。チェーンに載るのは照合結果のハッシュだけ。
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export interface Resident {
  id: string;
  name: string;
  address: string;
  cell: string;
  household: number;
  building: string; // wood_1f / wood_2f / rc_5f など
  wallet: string | null; // 登録済みのXRPL口座（ここでは .wallets.json の名前 or アドレス）
}

export interface Claim {
  id: string;
  claimed_address: string;
  wallet: string; // 受け取り口座のアドレス
}

export type IdResult =
  | { ok: true; resident: Resident; recordHash: string }
  | { ok: false; reason: string };

export function loadResidents(): Resident[] {
  return JSON.parse(readFileSync("data/residents.json", "utf8"));
}

// walletOf: 台帳の wallet 欄（"victim" などの名前）を実際のアドレスに変換する関数
export function verifyIdentity(claim: Claim, residents: Resident[], walletOf: (w: string) => string | null): IdResult {
  const r = residents.find((x) => x.id === claim.id);
  if (!r) return { ok: false, reason: "IDが住民台帳にない" };
  if (r.address !== claim.claimed_address) return { ok: false, reason: "申請の住所が台帳と一致しない" };
  const registered = r.wallet ? walletOf(r.wallet) : null;
  if (!registered) return { ok: false, reason: "受け取り口座が未登録" };
  if (registered !== claim.wallet) return { ok: false, reason: "登録された口座と違う口座への振込を求めている" };
  // 照合に使った記録のハッシュ（Credential の URI に入れる。個人情報そのものは載せない）
  const recordHash = createHash("sha256").update(`${r.id}|${r.address}|${r.cell}|${registered}`).digest("hex");
  return { ok: true, resident: r, recordHash };
}

// 浸水深による簡易判定ができる建物か（木造・プレハブの1〜2階建て）
export const simpleJudgeable = (building: string) => /^(wood|prefab)_[12]f$/.test(building);
