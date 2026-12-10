// Gather household facts: size from the mock resident register, repeat victim from on-chain certificates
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
    // does the subject hold an accepted FINAL certificate from the same municipality for a different disaster?
    repeatVictim = creds.some((c) => c.issuer === issuer && c.disasterId !== currentDisaster && c.stage === "HON" && c.accepted);
  }
  return { household, repeatVictim };
}
