// 罹災証明（XRPLのCredential）を扱う関数
//
// 設計：
//   CredentialType = "RISAI:<災害ID>"           例: RISAI:KUMA2026
//     → 発行者・対象・種類の組は1つしか作れないので、同じ災害での二重発行がプロトコル上できない
//     → 被害区分を種類に入れると、区分違いで何枚も発行できてしまうので入れない
//   URI = "stage=<KARI|HON>;cat=<区分>;h=<元データのハッシュ>"
//     → 仮認定か本認定か、被害区分、オラクル判定や模擬IDなど元データのハッシュ（個人情報は載せない）
//   区分が変わったら「取り消し（CredentialDelete）→ 再発行」で更新する
import {
  convertStringToHex,
  convertHexToString,
  type Client,
  type Wallet,
  type CredentialCreate,
  type CredentialAccept,
  type CredentialDelete,
  type TxResponse,
} from "xrpl";

export type Stage = "KARI" | "HON"; // 仮認定 / 本認定

export interface RisaiInfo {
  disasterId: string;
  stage: Stage;
  category: string;  // ZENKAI / DAIKIBO / CHUKIBO / HANKAI / ICHIBU
  dataHash: string;  // 元データのハッシュ（16進の先頭16文字程度で十分）
}

export interface CredentialView extends RisaiInfo {
  issuer: string;
  subject: string;
  accepted: boolean;
  expiration?: number;
}

const LSF_ACCEPTED = 0x00010000;

export const credentialType = (disasterId: string) => convertStringToHex(`RISAI:${disasterId}`);

function encodeUri(i: RisaiInfo) {
  return convertStringToHex(`stage=${i.stage};cat=${i.category};h=${i.dataHash}`);
}

function decode(typeHex: string, uriHex?: string): Omit<RisaiInfo, never> | null {
  const type = convertHexToString(typeHex);
  if (!type.startsWith("RISAI:")) return null;
  const kv = Object.fromEntries(
    (uriHex ? convertHexToString(uriHex) : "").split(";").map((p) => p.split("=") as [string, string]),
  );
  return { disasterId: type.slice(6), stage: kv.stage as Stage, category: kv.cat, dataHash: kv.h };
}

export function resultCode(res: TxResponse): string {
  const meta = res.result.meta;
  return typeof meta === "object" && meta ? meta.TransactionResult : "unknown";
}

// 自治体が発行する
export async function issueRisai(client: Client, municipal: Wallet, subject: string, info: RisaiInfo, expiration?: number) {
  const tx: CredentialCreate = {
    TransactionType: "CredentialCreate",
    Account: municipal.address,
    Subject: subject,
    CredentialType: credentialType(info.disasterId),
    URI: encodeUri(info),
    ...(expiration ? { Expiration: expiration } : {}),
  };
  return client.submitAndWait(tx, { wallet: municipal, autofill: true });
}

// 被災者が受け取りを承認する（承認するまで有効にならない）
export async function acceptRisai(client: Client, victim: Wallet, issuer: string, disasterId: string) {
  const tx: CredentialAccept = {
    TransactionType: "CredentialAccept",
    Account: victim.address,
    Issuer: issuer,
    CredentialType: credentialType(disasterId),
  };
  return client.submitAndWait(tx, { wallet: victim, autofill: true });
}

// 自治体が取り消す（区分の更新や不正発覚時）
export async function revokeRisai(client: Client, municipal: Wallet, subject: string, disasterId: string) {
  const tx: CredentialDelete = {
    TransactionType: "CredentialDelete",
    Account: municipal.address,
    Subject: subject,
    CredentialType: credentialType(disasterId),
  };
  return client.submitAndWait(tx, { wallet: municipal, autofill: true });
}

// ある口座が持っている罹災証明を、チェーンから直接読んで一覧にする
export async function listRisai(client: Client, subject: string): Promise<CredentialView[]> {
  const res = await client.request({ command: "account_objects", account: subject, type: "credential" });
  const out: CredentialView[] = [];
  for (const o of res.result.account_objects as any[]) {
    if (o.Subject !== subject) continue; // 自分が発行者のものは除く
    const info = decode(o.CredentialType, o.URI);
    if (!info) continue;
    out.push({
      ...info,
      issuer: o.Issuer,
      subject: o.Subject,
      accepted: (o.Flags & LSF_ACCEPTED) !== 0,
      expiration: o.Expiration,
    });
  }
  return out;
}

// 給付の前に呼ぶ確認：「この発行者が出した、この災害の、承認済み・期限内の罹災証明があるか」
export async function verifyRisai(client: Client, subject: string, issuer: string, disasterId: string) {
  const list = await listRisai(client, subject);
  const c = list.find((x) => x.issuer === issuer && x.disasterId === disasterId);
  if (!c) return { ok: false as const, reason: "罹災証明がない" };
  if (!c.accepted) return { ok: false as const, reason: "被災者が未承認" };
  if (c.expiration) {
    const ledger = await client.request({ command: "ledger", ledger_index: "validated" });
    if (ledger.result.ledger.close_time >= c.expiration) return { ok: false as const, reason: "期限切れ" };
  }
  return { ok: true as const, credential: c };
}
