// 多層ドナーのルールエンジン
//
//   各プログラム（国・県・市・海外NGO）は自分の条件を持つ：
//     min_category            … 対象とする最も軽い区分（国は中規模半壊以上、など）
//     amounts                 … 区分ごとの基本の支給額（被害度に応じた区分）
//     single_household_factor … 単身世帯の倍率（実際の支援金制度では 3/4）
//     repeat_bonus_ratio      … 繰り返し被災した世帯への上乗せ率
//     household_cap           … 1世帯あたりの上限（そのプログラムから払う総額の上限）
//     advance_ratio_max       … 先払い比率の上限
//     advance_valid_sec       … 先払いエスクローの請求期限（デモ用に秒。本番は数か月）
//
//   1世帯の総額（entitlement）：
//     基本額 × 単身倍率（1人世帯なら）× (1 + 上乗せ率)（繰り返し被災なら）→ 世帯上限で頭打ち
//   先払い：
//     先払い率 = min(受給資格判定の比率(確信度で 0.5 / 0.3 / 0), プログラムの上限)
//     先払い額 = 総額(推定の下限の区分) × 先払い率   ← 下限の区分なので払いすぎにならない
//   後払い：
//     後払い額 = 総額(本認定の区分) − 受け取り済み（本認定のときに計算する）
import { readFileSync } from "node:fs";
import { CATEGORY_RANK, type DamageCategory } from "../oracle/schema.js";
import type { Decision } from "../eligibility/decide.js";

export interface Program {
  key: string;
  name: string;
  signer: string; // マルチシグの署名者（ドナー側）。もう1人は自治体
  pool: number;
  min_category: DamageCategory;
  amounts: Partial<Record<DamageCategory, number>>;
  single_household_factor?: number;
  repeat_bonus_ratio?: number;
  household_cap?: number;
  advance_ratio_max: number;
  advance_valid_sec: number;
}

// 世帯の事情（模擬住民台帳と、チェーン上の罹災証明から分かること）
export interface HouseholdContext {
  household: number;      // 世帯人数
  repeatVictim: boolean;  // 別の災害の本認定の罹災証明も持っている
}

export interface Entitlement {
  eligible: boolean;
  reason?: string;
  base: number;
  total: number;          // 倍率・上乗せ・上限を反映した総額
  notes: string[];        // 計算の内訳（ダッシュボード・ログ用）
}

export interface Payout {
  program: string;
  eligible: boolean;
  reason?: string;
  category?: DamageCategory;
  total?: number;   // 区分に対する総額（倍率・上乗せ・上限込み）
  ratio?: number;   // 実際の先払い率
  advance?: number; // 先払い額
  notes?: string[];
}

const floor2 = (x: number) => Math.floor(x * 100 + 1e-9) / 100;

// 金額の縮小率。本物のRLUSD（1日100 RLUSDまで）で動かすときは既定で 1/25 にする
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

// あるプログラムが、ある区分の世帯に払う総額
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
