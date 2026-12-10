// Helpers for sending transactions from a multisig account (needs several signatures)
import { multisign, type Client, type SubmittableTransaction, type Wallet, type TxResponse } from "xrpl";

// every signer signs, then the signatures are combined into one transaction and submitted
export async function submitMultisigned<T extends SubmittableTransaction>(
  client: Client,
  tx: T,
  signers: Wallet[],
): Promise<{ res: TxResponse; prepared: T }> {
  // 2nd argument = number of signers; multisig fees scale with it
  const prepared = await client.autofill(tx, signers.length);
  // each signer signs "for multisig" (2nd argument of sign = true)
  const blobs = signers.map((w) => w.sign(prepared, true).tx_blob);
  // combine the signatures into one transaction
  const combined = multisign(blobs);
  const res = await client.submitAndWait(combined);
  return { res, prepared };
}

// submit a transaction that is expected to fail and return only the result code (for the demo)
export async function submitExpectFailure(client: Client, txBlob: string): Promise<string> {
  const r = await client.submit(txBlob);
  return r.result.engine_result;
}
