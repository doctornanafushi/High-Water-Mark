// エスクローの「秘密の値」（PREIMAGE-SHA-256 という暗号条件）を作る
//
//   preimage（秘密の値, 32バイト）  … 自治体だけが持つ。受け取り時に Fulfillment として公開される
//   condition（そのハッシュ）        … エスクロー作成時にチェーンに登録する
//
// XRPLは crypto-conditions という規格の形式（DER）で受け取るので、決まったバイト列を前後に付ける。
import { createHash, randomBytes } from "node:crypto";

export interface CryptoCondition {
  preimage: string;    // 秘密の値（hex）。エスクローごとに必ず別の値を使う
  condition: string;   // EscrowCreate の Condition に入れる値（hex, 大文字）
  fulfillment: string; // EscrowFinish の Fulfillment に入れる値（hex, 大文字）
}

export function makeCondition(): CryptoCondition {
  const preimage = randomBytes(32);
  const fingerprint = createHash("sha256").update(preimage).digest();

  // Condition:   A0 25 | 80 20 <sha256(preimage)> | 81 01 <preimageの長さ=0x20>
  const condition = Buffer.concat([
    Buffer.from("A0258020", "hex"),
    fingerprint,
    Buffer.from("810120", "hex"),
  ]);

  // Fulfillment: A0 22 | 80 20 <preimage>
  const fulfillment = Buffer.concat([Buffer.from("A0228020", "hex"), preimage]);

  return {
    preimage: preimage.toString("hex").toUpperCase(),
    condition: condition.toString("hex").toUpperCase(),
    fulfillment: fulfillment.toString("hex").toUpperCase(),
  };
}
