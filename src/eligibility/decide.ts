// Decide one claim (ID check × zone damage score × photo AI)
//
//   Outcomes:
//     ADVANCE … an advance may be paid (with a ratio and the category to base it on)
//     REVIEW  … needs a human; no advance (goes to the field survey)
//     REJECT  … not eligible
//
//   The advance ratio depends on how many sources say "flooded":
//     satellite SAR / hydraulic model / claimant's photo → 3 agree: 50%, 2 agree: 30%, fewer: 0% (review)
//   The advance category is the LIGHTER of the zone estimate (with a −30 cm margin) and the photo's lower bound
import { assess, categoryFromDepth, CATEGORY_RANK, type DamageCategory, type Judgement } from "../oracle/schema.js";
import { verifyIdentity, simpleJudgeable, type Claim, type Resident } from "./id-bridge.js";
import type { ZoneScore } from "./zones.js";
import type { JuryResult } from "../oracle/jury-vote.js";

// Can a single photo judgement not settle this (so it should go to the jury)?
//   above/below floor undecided, or low confidence
export function needsJury(photo: Judgement): boolean {
  const pa = assess(photo);
  if (pa.category === "NONE") return false; // non-flood photos go to review, not to the jury
  return pa.needsReview || photo.confidence < 0.7;
}

export const ZONE_MARGIN_CM = 30; // expected error of the zone estimate

export interface Decision {
  claimId: string;
  decision: "ADVANCE" | "REVIEW" | "REJECT";
  ratio: number;                       // advance ratio 0 / 0.3 / 0.5
  advanceCategory: DamageCategory | null; // category the advance is based on
  zone?: string;
  agree?: number;
  sources?: { sar: boolean; model: boolean; photo: boolean };
  recordHash?: string;
  reasons: string[];
}

const lighter = (a: DamageCategory, b: DamageCategory) => (CATEGORY_RANK[a] <= CATEGORY_RANK[b] ? a : b);

export function decide(
  claim: Claim,
  photo: Judgement | null,
  zones: ZoneScore[],
  residents: Resident[],
  walletOf: (w: string) => string | null,
  jury?: JuryResult, // jury result (only passed for photos where needsJury is true)
): Decision {
  const base = { claimId: claim.id, ratio: 0, advanceCategory: null };

  // 1. ID check
  const idr = verifyIdentity(claim, residents, walletOf);
  if (!idr.ok) return { ...base, decision: "REJECT", reasons: [`ID照合: ${idr.reason}`] };
  const r = idr.resident;

  // 2. Zone
  const zone = zones.find((z) => z.id === r.cell);
  if (!zone) return { ...base, decision: "REJECT", reasons: ["住所のゾーンが被害スコアにない"] };
  const common = { zone: zone.id, recordHash: idr.recordHash };
  if (!zone.sources.sar && !zone.sources.model) {
    return { ...base, ...common, decision: "REJECT", reasons: ["住所のゾーンに浸水の形跡がない（衛星・水理モデルとも浸水なし）"] };
  }

  // 3. Building type
  if (!simpleJudgeable(r.building)) {
    return { ...base, ...common, decision: "REVIEW", reasons: [`浸水深による簡易判定の対象外の建物（${r.building}）→ 本調査へ`] };
  }

  // 4. Photo
  if (!photo) return { ...base, ...common, decision: "REVIEW", reasons: ["写真が未提出"] };
  const pa = assess(photo);
  if (pa.category === "NONE") {
    return { ...base, ...common, decision: "REVIEW", reasons: ["写真が浸水被害の写真ではない（不正・誤提出の可能性）"] };
  }
  let photoFlooded = photo.water_above_floor && !pa.needsReview;
  let photoLower = pa.lowerCategory;
  const juryNote: string[] = [];
  if (jury) {
    juryNote.push(`陪審（${Object.keys(jury.votes).length}モデル）の重みつき投票 S=${jury.score}`);
    if (jury.decision === "REVIEW") {
      return { ...base, ...common, decision: "REVIEW", reasons: [...juryNote, "陪審の結果が0.5付近（0.45〜0.55）→ 人の確認へ"] };
    }
    photoFlooded = jury.decision === "FLOOR";
    // if the jury says above floor, the photo's lower bound is at least half-destroyed
    if (photoFlooded && CATEGORY_RANK[photoLower] < CATEGORY_RANK.HANKAI) photoLower = "HANKAI";
  }

  // 5. Source agreement
  const sources = { sar: zone.sources.sar, model: zone.sources.model, photo: photoFlooded };
  const agree = [sources.sar, sources.model, sources.photo].filter(Boolean).length;
  const reasons: string[] = [...juryNote];
  if (!sources.sar) reasons.push("衛星SARでは浸水を検知していない");
  if (!sources.model) reasons.push("水理モデルでは床上浸水にならない");
  if (!sources.photo) reasons.push(jury ? "陪審の判断は床下" : pa.needsReview ? `写真が要確認（${pa.reasons.join(" / ")}）` : "写真では床下浸水");

  // 6. Advance category (the lighter of zone and photo)
  const zoneLower = categoryFromDepth(zone.fused_floor_depth_cm - ZONE_MARGIN_CM, zone.fused_floor_depth_cm - ZONE_MARGIN_CM > 0);
  const advanceCategory = lighter(zoneLower, photoLower);

  let ratio = agree >= 3 ? 0.5 : agree === 2 ? 0.3 : 0;
  if (CATEGORY_RANK[advanceCategory] <= CATEGORY_RANK.ICHIBU) {
    ratio = 0;
    reasons.push("先払いの基準区分が床下浸水以下");
  }

  return {
    ...base,
    ...common,
    decision: ratio > 0 ? "ADVANCE" : "REVIEW",
    ratio,
    advanceCategory: ratio > 0 ? advanceCategory : null,
    agree,
    sources,
    reasons,
  };
}
