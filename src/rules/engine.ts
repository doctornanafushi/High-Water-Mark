// Multi-tier donor rule engine
//
//   Each program (national, prefecture, city, international NGO) has its own conditions:
//     min_category            … lightest category covered (national: medium-scale half-destroyed or worse, etc.)
//     amounts                 … base amount per damage category
//     single_household_factor … multiplier for single-person households (3/4 in the real support scheme)
//     repeat_bonus_ratio      … bonus for households hit by a previous disaster
//     household_cap           … cap per household (total this program pays)
//     advance_ratio_max       … maximum advance ratio
//     advance_valid_sec       … claim window of an advance escrow (seconds for the demo; months in production)
//
//   Household entitlement:
//     base × single factor (if 1 person) × (1 + bonus) (if repeat victim) → capped by household_cap
//   Advance:
//     ratio  = min(eligibility ratio (0.5 / 0.3 / 0 by confidence), program maximum)
//     amount = entitlement(lower-bound category) × ratio   ← lower bound, so it cannot overpay
//   Remaining payout:
//     amount = entitlement(final category) − already received (computed at final certification)
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { CATEGORY_RANK, type DamageCategory } from "../oracle/schema.js";
import type { Decision } from "../eligibility/decide.js";

export interface Program {
  key: string;
  name: string;
  signer: string; // multisig signer on the donor side; the other signer is the municipality
  pool: number;
  min_category: DamageCategory;
  amounts: Partial<Record<DamageCategory, number>>;
  single_household_factor?: number;
  repeat_bonus_ratio?: number;
  household_cap?: number;
  advance_ratio_max: number;
  advance_valid_sec: number;
}

// household facts (from the mock resident register and on-chain damage certificates)
export interface HouseholdContext {
  household: number;      // household size
  repeatVictim: boolean;  // also holds a FINAL certificate for another disaster
}

export interface Entitlement {
  eligible: boolean;
  reason?: string;
  base: number;
  total: number;          // total after factor, bonus and cap
  notes: string[];        // breakdown of the calculation (for the dashboard and logs)
}

export interface Payout {
  program: string;
  eligible: boolean;
  reason?: string;
  category?: DamageCategory;
  total?: number;   // entitlement for the category (factor, bonus and cap included)
  ratio?: number;   // actual advance ratio
  advance?: number; // advance amount
  notes?: string[];
}

const floor2 = (x: number) => Math.floor(x * 100 + 1e-9) / 100;

// amount scale. With real RLUSD (100 RLUSD/day faucet) the default is 1/25
export function amountScale(): number {
  if (process.env.AMOUNT_SCALE) return Number(process.env.AMOUNT_SCALE);
  return process.env.RLUSD_MODE === "real" ? 0.04 : 1;
}

export function loadPrograms(): Program[] {
  const ps: Program[] = JSON.parse(readFileSync("data/programs.json", "utf8")).programs;
  const k = amountScale();
  if (k === 1) return ps;
  const sc = (x: number) => floor2(x * k);
  return ps.map((p) => ({
    ...p,
    pool: sc(p.pool),
    household_cap: p.household_cap === undefined ? undefined : sc(p.household_cap),
    amounts: Object.fromEntries(Object.entries(p.amounts).map(([c, v]) => [c, sc(v as number)])) as Program["amounts"],
  }));
}

// SHA-256 of a program's rules (after scaling), as JSON with sorted keys
// recorded in a Memo when the program account is created, so anyone can check it later
export const RULES_MEMO_TYPE = "rules/program/v1";
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as any)[k])]));
  return v;
}
export function ruleHash(p: Program): string {
  return createHash("sha256").update(JSON.stringify(canonical(p))).digest("hex");
}

// total that a program pays a household of a given category
export function entitlement(p: Program, cat: DamageCategory, ctx: HouseholdContext): Entitlement {
  if (CATEGORY_RANK[cat] < CATEGORY_RANK[p.min_category]) {
    return { eligible: false, reason: `対象外の区分（${p.min_category} 以上が対象）`, base: 0, total: 0, notes: [] };
  }
  const base = p.amounts[cat] ?? 0;
  const notes: string[] = [`基本額 ${base}`];
  let total = base;
  if (ctx.household === 1 && p.single_household_factor && p.single_household_factor !== 1) {
    total *= p.single_household_factor;
    notes.push(`単身世帯 ×${p.single_household_factor}`);
  }
  if (ctx.repeatVictim && p.repeat_bonus_ratio) {
    total *= 1 + p.repeat_bonus_ratio;
    notes.push(`繰り返し被災 +${p.repeat_bonus_ratio * 100}%`);
  }
  if (p.household_cap !== undefined && total > p.household_cap) {
    notes.push(`世帯上限 ${p.household_cap} で頭打ち（計算上 ${floor2(total)}）`);
    total = p.household_cap;
  }
  total = floor2(total);
  return { eligible: total > 0, base, total, notes };
}

export function planAdvance(d: Decision, programs: Program[], ctx: HouseholdContext): Payout[] {
  return programs.map((p): Payout => {
    if (d.decision !== "ADVANCE" || !d.advanceCategory) {
      return { program: p.key, eligible: false, reason: `判定が ${d.decision}` };
    }
    const cat = d.advanceCategory;
    const ent = entitlement(p, cat, ctx);
    if (!ent.eligible) return { program: p.key, eligible: false, reason: ent.reason, category: cat };
    const ratio = Math.min(d.ratio, p.advance_ratio_max);
    const advance = floor2(ent.total * ratio);
    return { program: p.key, eligible: advance > 0, category: cat, total: ent.total, ratio, advance, notes: ent.notes };
  });
}
