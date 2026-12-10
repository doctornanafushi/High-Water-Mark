// Functions for damage certificates (XRPL Credentials, XLS-70)
//
// Design:
//   CredentialType = "RISAI:<disaster ID>"     e.g. RISAI:KUMA2026
//     → only one credential can exist per (issuer, subject, type), so double issuance for one disaster is impossible at the protocol level
//     → the damage category is NOT part of the type, otherwise several certificates with different categories could coexist
//   URI = "stage=<KARI|HON>;cat=<category>;h=<hash of the source records>"
//     → provisional (KARI) or final (HON), the category, and a hash of the oracle result / mock ID check (no personal data)
//   When the category changes, update by delete (CredentialDelete) → re-issue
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

export type Stage = "KARI" | "HON"; // provisional / final

export interface RisaiInfo {
  disasterId: string;
  stage: Stage;
  category: string;  // ZENKAI / DAIKIBO / CHUKIBO / HANKAI / ICHIBU
  dataHash: string;  // hash of the source records (the first ~16 hex chars are enough)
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

// issued by the municipality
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

// the victim accepts it (it is not valid until accepted)
export async function acceptRisai(client: Client, victim: Wallet, issuer: string, disasterId: string) {
  const tx: CredentialAccept = {
    TransactionType: "CredentialAccept",
    Account: victim.address,
    Issuer: issuer,
    CredentialType: credentialType(disasterId),
  };
  return client.submitAndWait(tx, { wallet: victim, autofill: true });
}

// revoked by the municipality (category update or fraud)
export async function revokeRisai(client: Client, municipal: Wallet, subject: string, disasterId: string) {
  const tx: CredentialDelete = {
    TransactionType: "CredentialDelete",
    Account: municipal.address,
    Subject: subject,
    CredentialType: credentialType(disasterId),
  };
  return client.submitAndWait(tx, { wallet: municipal, autofill: true });
}

// list an account's damage certificates, read directly from the chain
export async function listRisai(client: Client, subject: string): Promise<CredentialView[]> {
  const res = await client.request({ command: "account_objects", account: subject, type: "credential" });
  const out: CredentialView[] = [];
  for (const o of res.result.account_objects as any[]) {
    if (o.Subject !== subject) continue; // skip the ones we issued ourselves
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

// call before any payout: "does this subject hold an accepted, unexpired certificate for this disaster from this issuer?"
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
