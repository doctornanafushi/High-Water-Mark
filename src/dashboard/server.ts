// Dashboard (for donors and the municipality)
//   npm run dashboard → http://localhost:8080
//
//   Shows:
//     - per program (national, prefecture, city, NGO): pool balance / paid / in escrow / returned
//     - every escrow's status (time left if unclaimed) with an explorer link
//     - eligibility decisions, the per-zone damage map, the clawback list
//   Admin action: run the keeper (return expired escrows)
//
//   Balances are read directly from Testnet. If offline, values computed from the records are shown (marked "offline").
//   Escrow secrets (Fulfillment) are never sent to the browser.
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "xrpl";
import { connect, loadWallet, hasWallet, EXPLORER } from "../common.js";
import { tokenBalance, rlusdIssuer, isRealRlusd } from "../token.js";
import { loadPrograms } from "../rules/engine.js";
import { loadEscrows } from "../escrow-store.js";
import { scoreZones } from "../eligibility/zones.js";
import { runKeeper, ledgerTime } from "../keeper-lib.js";
import { isoTimeToRippleTime } from "xrpl";

const PORT = Number(process.env.PORT ?? 8080);
const HTML = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.html"), "utf8");
const readJson = (p: string, fallback: unknown) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : fallback);

let client: Client | null = null;
async function getClient(): Promise<Client | null> {
  if (process.env.NO_CHAIN) return null;
  if (client?.isConnected()) return client;
  try { client = await connect(1); return client; } catch { client = null; return null; }
}

async function state() {
  const live = await getClient();
  const programs = loadPrograms();
  const escrows = loadEscrows();
  const now = live ? await ledgerTime(live).catch(() => null) : null;
  const nowRipple = now ?? isoTimeToRippleTime(new Date().toISOString());
  let issuer: string | null = null;
  try { issuer = rlusdIssuer(); } catch { issuer = null; }

  const progs = [];
  for (const p of programs) {
    const mine = escrows.filter((e) => e.program === p.key);
    const sum = (st: string) => Math.round(mine.filter((e) => e.status === st).reduce((s, e) => s + e.amount, 0) * 100) / 100;
    const paid = sum("claimed"), locked = sum("pending"), returned = sum("returned");
    const addr = hasWallet(`program_${p.key}`) ? loadWallet(`program_${p.key}`).address : null;
    let balance: number | null = null;
    if (live && addr && issuer) balance = Number(await tokenBalance(live, addr, issuer).catch(() => NaN));
    if (balance === null || Number.isNaN(balance)) balance = Math.round((p.pool - paid - locked) * 100) / 100;
    progs.push({
      key: p.key, name: p.name, address: addr, pool: p.pool, balance, paid, locked, returned,
      rules: {
        min_category: p.min_category, amounts: p.amounts, advance_ratio_max: p.advance_ratio_max,
        single_household_factor: p.single_household_factor, repeat_bonus_ratio: p.repeat_bonus_ratio, household_cap: p.household_cap,
      },
    });
  }

  const elig = readJson("data/eligibility.json", { disasterId: "-", zoneHash: "-", results: [] });
  let zones: unknown[] = [];
  try { zones = scoreZones().zones; } catch { /* data がなければ空 */ }

  return {
    live: !!live && now !== null,
    rlusd: isRealRlusd() ? "Testnet RLUSD" : "模擬RLUSD",
    ledgerTime: nowRipple,
    explorer: EXPLORER,
    disasterId: elig.disasterId,
    zoneHash: elig.zoneHash,
    programs: progs,
    escrows: escrows.map(({ fulfillment: _f, condition: _c, ...e }) => ({ ...e, secondsLeft: e.cancelAfter - nowRipple })),
    decisions: elig.results,
    zones,
    clawback: readJson("data/clawback.json", []),
  };
}

createServer(async (req, res) => {
  try {
    if (req.url === "/" || req.url?.startsWith("/index.html")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(HTML);
    }
    if (req.url === "/api/state") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify(await state()));
    }
    if (req.url === "/api/keeper" && req.method === "POST") {
      const c = await getClient();
      if (!c) { res.writeHead(503); return res.end(JSON.stringify({ error: "Testnetにつながっていません" })); }
      const logs = await runKeeper(c, loadWallet("municipal"));
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ logs }));
    }
    res.writeHead(404); res.end("not found");
  } catch (e) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: (e as Error).message }));
  }
}).listen(PORT, () => console.log(`ダッシュボード: http://localhost:${PORT}`));
