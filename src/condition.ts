// Create the escrow secret (a PREIMAGE-SHA-256 crypto-condition)
//
//   preimage (the secret, 32 bytes) … held only by the municipality; revealed as the Fulfillment on release
//   condition (its hash)            … registered on-chain when the escrow is created
//
// XRPL expects the crypto-conditions DER encoding, so fixed bytes are added before and after.
import { createHash, randomBytes } from "node:crypto";

export interface CryptoCondition {
  preimage: string;    // the secret (hex). Always use a different value per escrow
  condition: string;   // value for EscrowCreate.Condition (hex, upper case)
  fulfillment: string; // value for EscrowFinish.Fulfillment (hex, upper case)
}

export function makeCondition(): CryptoCondition {
  const preimage = randomBytes(32);
  const fingerprint = createHash("sha256").update(preimage).digest();

  // Condition:   A0 25 | 80 20 <sha256(preimage)> | 81 01 <preimage length = 0x20>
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
