// The output shape of a photo judgement, and the flood depth → damage category rules
//
// Key design decision: the AI only reports what it can read from the photo (an estimated flood depth).
// The damage category is decided by the functions in this file, which encode the Cabinet Office criteria (not by the AI).

// JSON the AI must return; Gemini and Claude use the same schema
export const JUDGEMENT_SCHEMA = {
  type: "object",
  properties: {
    is_flood_damage_photo: {
      type: "boolean",
      description: "建物の浸水被害（水そのもの、または水が引いた後の水跡）が写っている写真か",
    },
    scene: { type: "string", enum: ["indoor", "outdoor", "unclear"] },
    water_above_floor: {
      type: "boolean",
      description: "水が住宅の床面より上まで来たか（床上浸水か）",
    },
    level_source: {
      type: "string",
      enum: ["water_mark", "current_water", "none"],
      description: "最高水位の根拠。水が引いた後の泥や水跡なら water_mark、今の水面なら current_water",
    },
    depth_above_floor_cm: {
      type: "number",
      description: "床面から最も高い水位（水跡）までの推定値(cm)。床下浸水なら0",
    },
    depth_min_cm: { type: "number", description: "推定の下限(cm)" },
    depth_max_cm: { type: "number", description: "推定の上限(cm)" },
    confidence: { type: "number", description: "推定の確からしさ 0.0〜1.0" },
    reference_objects: {
      type: "array",
      items: { type: "string" },
      description: "高さの基準に使ったもの（例：コンセント、ドアノブ、窓枠、階段の段）",
    },
    evidence: { type: "string", description: "判断の根拠（日本語で1〜3文）" },
  },
  required: [
    "is_flood_damage_photo",
    "scene",
    "water_above_floor",
    "level_source",
    "depth_above_floor_cm",
    "depth_min_cm",
    "depth_max_cm",
    "confidence",
    "reference_objects",
    "evidence",
  ],
} as const;

export interface Judgement {
  is_flood_damage_photo: boolean;
  scene: "indoor" | "outdoor" | "unclear";
  water_above_floor: boolean;
  level_source: "water_mark" | "current_water" | "none";
  depth_above_floor_cm: number;
  depth_min_cm: number;
  depth_max_cm: number;
  confidence: number;
  reference_objects: string[];
  evidence: string;
}

export const PROMPT = `You are assisting a municipal disaster damage assessment in Japan.
Look at the photo of a house affected by a river flood and estimate the HIGHEST level the flood water reached,
measured from the INDOOR FLOOR LEVEL of the house (床上浸水深).

How to find the highest level:
- The water may have already receded. The highest level is usually shown by a MUD LINE, STAIN or DEBRIS LINE
  on walls, doors, siding or fences — NOT by the current water surface. Always look for such traces first,
  and use the higher of (trace, current water surface).
- The indoor floor level of a typical Japanese wooden house is about the TOP OF THE CONCRETE FOUNDATION
  (the band at the bottom of the outer wall where the siding starts), about 40-60cm above the ground.
  A mud line or stain on the siding / door above the foundation top means water ABOVE the floor (床上浸水).
- Compare the level with objects of known height: electrical outlets ~25cm above floor, door knobs ~90cm,
  window sills ~80-100cm, standard doors ~180-200cm, stair steps ~18-20cm.
- If the highest level is near the foundation top and you cannot tell whether it passed the floor,
  give a range that covers both (e.g. depth_min_cm=0, depth_max_cm=30) and lower the confidence.

Rules:
- If water (including traces) stayed below the indoor floor, set water_above_floor=false and depth_above_floor_cm=0.
- If the photo does not show flood damage to a building, set is_flood_damage_photo=false, level_source="none" and confidence=0.
- Give an honest range (depth_min_cm, depth_max_cm). Make the range wider when unsure.
- Do not guess the damage category. Only report what can be measured from the photo.
- Write "evidence" in Japanese, and say which trace or water surface you used.`;

// ---------------------------------------------------------------------------
// Flood depth → damage category (Cabinet Office guideline for residential damage assessment, flood-depth method,
// wooden / prefab detached houses of 1–2 storeys, no external force)
//   ≥1.8 m above floor → fully destroyed / 1–1.8 m → large-scale half / 0.5–1 m → medium-scale half
//   <0.5 m above floor → half-destroyed / below floor → partial damage (below semi-half)
// Note: in production, check the numbers against the latest guideline
// ---------------------------------------------------------------------------
export type DamageCategory = "ZENKAI" | "DAIKIBO" | "CHUKIBO" | "HANKAI" | "ICHIBU" | "NONE";

export const CATEGORY_LABEL: Record<DamageCategory, string> = {
  ZENKAI: "全壊",
  DAIKIBO: "大規模半壊",
  CHUKIBO: "中規模半壊",
  HANKAI: "半壊",
  ICHIBU: "一部損壊（床下浸水）",
  NONE: "被害なし（浸水被害の写真ではない）",
};

// severity order of the categories (higher = larger payout); used to detect overpayment
export const CATEGORY_RANK: Record<DamageCategory, number> = {
  NONE: 0, ICHIBU: 1, HANKAI: 2, CHUKIBO: 3, DAIKIBO: 4, ZENKAI: 5,
};

// category boundaries (cm); if the estimate range crosses one, the category is not settled
const BOUNDARIES = [0, 50, 100, 180];

export interface Assessment {
  category: DamageCategory;      // category of the point estimate
  lowerCategory: DamageCategory; // category of the lower bound (the basis for the advance)
  needsReview: boolean;          // needs a human check (stops the advance)
  reasons: string[];             // reasons for review
  notes: string[];               // notes (the advance uses the lower bound, so these do not stop it)
}

// AI judgement → category and whether to review. Again decided by rules, not by the AI
//   Review only when it is doubtful that anything should be paid at all:
//     - not a flood-damage photo / low confidence / above vs below floor undecided
//   Merely crossing a category boundary (50, 100, 180 cm) does not stop it: an advance on the lower bound cannot overpay
export function assess(j: Judgement): Assessment {
  if (!j.is_flood_damage_photo) {
    return {
      category: "NONE", lowerCategory: "NONE", needsReview: true,
      reasons: ["浸水被害の写真ではない（不正・誤提出の可能性）"], notes: [],
    };
  }
  const reasons: string[] = [];
  const notes: string[] = [];
  const category = categoryFromDepth(j.depth_above_floor_cm, j.water_above_floor);
  const lowerCategory = categoryFromDepth(j.depth_min_cm, j.depth_min_cm > 0);

  if (j.confidence < 0.5) reasons.push(`確信度が低い (${j.confidence})`);
  if (j.depth_min_cm <= 0 && j.depth_max_cm > 0) reasons.push("床上か床下か決まらない（推定の幅が床面をまたぐ）");

  const crossed = BOUNDARIES.filter((b) => b > 0 && j.depth_min_cm < b && b < j.depth_max_cm);
  if (crossed.length) notes.push(`推定の幅が区分の境目をまたぐ（${crossed.join("cm, ")}cm）→ 先払いは下限の区分で`);
  if (j.level_source === "current_water") notes.push("現在の水面で判定（最高水位はこれ以上の可能性。下限としては安全）");

  return { category, lowerCategory, needsReview: reasons.length > 0, reasons, notes };
}

export function categoryFromDepth(depthAboveFloorCm: number, aboveFloor: boolean): DamageCategory {
  if (!aboveFloor || depthAboveFloorCm <= 0) return "ICHIBU";
  if (depthAboveFloorCm >= 180) return "ZENKAI";
  if (depthAboveFloorCm >= 100) return "DAIKIBO";
  if (depthAboveFloorCm >= 50) return "CHUKIBO";
  return "HANKAI";
}
