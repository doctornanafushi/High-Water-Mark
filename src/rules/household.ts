// 世帯の事情を集める：世帯人数は模擬住民台帳から、繰り返し被災はチェーン上の罹災証明から
import { readFileSync } from "node:fs";
import type { Client } from "xrpl";
import { listRisai } from "../credential.js";
import type { HouseholdContext } from "./engine.js";

export async function householdContext(
  client: Client | null,
  claimId: string,
  subject: string,
  issuer: string,
  currentDisaster: string,
): Promise<HouseholdContext> {
  const residents = JSON.parse(readFileSync("data/residents.json", "utf8")) as { id: string; household: number }[];
  const household = residents.find((r) => r.id === claimId)?.household ?? 1;
  let repeatVictim = false;
  if (client) {
    const creds = await listRisai(client, subject);
    // 同じ自治体が出した、今回とは別の災害の、本認定・承認済みの罹災証明があるか
    repeatVictim = creds.some((c) => c.issuer === issuer && c.disasterId !== currentDisaster && c.stage === "HON" && c.accepted);
  }
  return { household, repeatVictim };
}
