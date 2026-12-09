// 申請1件の受給資格を判定する（ID照合 × ゾーンの被害スコア × 写真AI判定）
//
//   判定結果：
//     ADVANCE … 先払いしてよい（比率と、先払いの基準にする区分つき）
//     REVIEW  … 人の確認が必要。先払いはしない（本調査へ）
//     REJECT  … 受給資格なし
//
//   先払いの比率は「浸水あり」と言っている情報源の数で決める：
//     衛星SAR / 水理モデル / 申請者の写真  → 3つ一致: 50%、2つ一致: 30%、それ以下: 0%（要確認）
//   先払いの基準にする区分は、ゾーンの推定（−30cmの余裕を見る）と写真の下限のうち「軽いほう」
import { assess, categoryFromDepth, CATEGORY_RANK, type DamageCategory, type Judgement } from "../oracle/schema.js";
import { verifyIdentity, simpleJudgeable, type Claim, type Resident } from "./id-bridge.js";
import type { ZoneScore } from "./zones.js";
import type { JuryResult } from "../oracle/jury-vote.js";

// 1枚の写真判定だけでは決めきれない（陪審に回すべき）か
//   床上か床下かが決まらない / 確信度が低い
export function needsJury(photo: Judgement): boolean {
  const pa = assess(photo);
  if (pa.category === "NONE") return false; // 浸水写真でないものは陪審ではなく要確認
  return pa.needsReview || photo.confidence < 0.7;
}

export const ZONE_MARGIN_CM = 30; // ゾーン推定の誤差の見込み

export interface Decision {
  claimId: string;
  decision: "ADVANCE" | "REVIEW" | "REJECT";
  ratio: number;                       // 先払いの比率 0 / 0.3 / 0.5
  advanceCategory: DamageCategory | null; // 先払いの基準にする区分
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
  jury?: JuryResult, // 陪審の結果（needsJury の写真だけ渡す）
): Decision {
  const base = { claimId: claim.id, ratio: 0, advanceCategory: null };

  // 1. ID照合
  const idr = verifyIdentity(claim, residents, walletOf);
  if (!idr.ok) return { ...base, decision: "REJECT", reasons: [`ID照合: ${idr.reason}`] };
  const r = idr.resident;

  // 2. ゾーン
  const zone = zones.find((z) => z.id === r.cell);
  if (!zone) return { ...base, decision: "REJECT", reasons: ["住所のゾーンが被害スコアにない"] };
  const common = { zone: zone.id, recordHash: idr.recordHash };
  if (!zone.sources.sar && !zone.sources.model) {
    return { ...base, ...common, decision: "REJECT", reasons: ["住所のゾーンに浸水の形跡がない（衛星・水理モデルとも浸水なし）"] };
  }

  // 3. 建物の種類
  if (!simpleJudgeable(r.building)) {
    return { ...base, ...common, decision: "REVIEW", reasons: [`浸水深による簡易判定の対象外の建物（${r.building}）→ 本調査へ`] };
  }

  // 4. 写真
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
    // 陪審が床上と判断したなら、写真の下限は少なくとも「半壊」
    if (photoFlooded && CATEGORY_RANK[photoLower] < CATEGORY_RANK.HANKAI) photoLower = "HANKAI";
  }

  // 5. 情報源の一致
  const sources = { sar: zone.sources.sar, model: zone.sources.model, photo: photoFlooded };
  const agree = [sources.sar, sources.model, sources.photo].filter(Boolean).length;
  const reasons: string[] = [...juryNote];
  if (!sources.sar) reasons.push("衛星SARでは浸水を検知していない");
  if (!sources.model) reasons.push("水理モデルでは床上浸水にならない");
  if (!sources.photo) reasons.push(jury ? "陪審の判断は床下" : pa.needsReview ? `写真が要確認（${pa.reasons.join(" / ")}）` : "写真では床下浸水");

  // 6. 先払いの区分（ゾーンと写真のうち軽いほう）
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
