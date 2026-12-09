// マルチシグ（複数人の署名がそろわないと動かない口座）から取引を送るための関数
import { multisign, type Client, type SubmittableTransaction, type Wallet, type TxResponse } from "xrpl";

// signers 全員が署名し、1つの取引にまとめて送信する
export async function submitMultisigned<T extends SubmittableTransaction>(
  client: Client,
  tx: T,
  signers: Wallet[],
): Promise<{ res: TxResponse; prepared: T }> {
  // 第2引数＝署名者の人数。マルチシグは人数分だけ手数料が上がるので、それを計算してもらう
  const prepared = await client.autofill(tx, signers.length);
  // 各署名者が「マルチシグ用」として署名する（sign の第2引数 true）
  const blobs = signers.map((w) => w.sign(prepared, true).tx_blob);
  // 署名をまとめて1つの取引にする
  const combined = multisign(blobs);
  const res = await client.submitAndWait(combined);
  return { res, prepared };
}

// 失敗する想定の取引を送って、結果コードだけ見る（デモ用）
export async function submitExpectFailure(client: Client, txBlob: string): Promise<string> {
  const r = await client.submit(txBlob);
  return r.result.engine_result;
}
