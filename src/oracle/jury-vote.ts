// Weighted majority vote of the jury (several models) — the Nitzan–Paroush decision rule
//
//   From each model's accuracy p_i, weight w_i = ln(p_i / (1 − p_i)), normalised ŵ_i = w_i / Σw.
//   S = sum of ŵ over the models that voted "above floor"
//     S > 0.55        → above floor
//     S < 0.45        → below floor
//     0.45 ≤ S ≤ 0.55 → review (send to a human)
//   In the 15-photo pilot, both photos the automatic rule got wrong had S ≈ 0.491.
//
//   Weights are computed from oracle/jury-votes.csv (output of npm run jury) and saved to data/jury-weights.json.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export const REVIEW_BAND: [number, number] = [0.45, 0.55];

export interface JuryWeights {
  source: string;
  n: number;
  laplace: boolean;
  models: { model: string; correct: number; p: number; w: number; normalized: number }[];
}

export type JuryDecision = "FLOOR" | "NO_FLOOR" | "REVIEW";
export interface JuryResult { score: number; decision: JuryDecision; votes: Record<string, 0 | 1> }

// build weights from jury-votes.csv (if laplace=true, p = (correct+1)/(n+2))
export function computeWeights(csvPath = "oracle/jury-votes.csv", laplace = false): JuryWeights {
  const [head, ...lines] = readFileSync(csvPath, "utf8").trim().split("\n");
  const cols = head.split(",");
  const models = cols.filter((c) => c.endsWith("_vote")).map((c) => c.slice(0, -5));
  const rows = lines.map((l) => l.split(","));
  const truthIdx = cols.indexOf("truth_floor");
  const out = models.map((m) => {
    const vi = cols.indexOf(`${m}_vote`);
    const valid = rows.filter((r) => r[vi] !== "");
    const correct = valid.filter((r) => r[vi] === r[truthIdx]).length;
    const p = laplace ? (correct + 1) / (valid.length + 2) : correct / valid.length;
    const pc = Math.min(Math.max(p, 1e-6), 1 - 1e-6); // avoid divergence at p = 0 or 1
    return { model: m, correct, p, w: Math.log(pc / (1 - pc)), normalized: 0 };
  }).filter((x) => x.w > 0); // models with accuracy ≤ 50% are left out of the jury
  const sum = out.reduce((s, x) => s + x.w, 0);
  for (const x of out) x.normalized = x.w / sum;
  return { source: csvPath, n: rows.length, laplace, models: out };
}

export function loadWeights(path = "data/jury-weights.json"): JuryWeights {
  if (!existsSync(path)) throw new Error(`${path} がありません。npm run jury-weights を実行してください`);
  return JSON.parse(readFileSync(path, "utf8"));
}

// combine the votes (above floor = 1 / below = 0); re-normalise without models that did not vote
export function aggregate(votes: Record<string, 0 | 1>, weights: JuryWeights): JuryResult {
  const present = weights.models.filter((m) => m.model in votes);
  const sum = present.reduce((s, m) => s + m.w, 0);
  const score = sum ? present.reduce((s, m) => s + (m.w / sum) * votes[m.model], 0) : 0.5;
  const decision: JuryDecision = score > REVIEW_BAND[1] ? "FLOOR" : score < REVIEW_BAND[0] ? "NO_FLOOR" : "REVIEW";
  return { score: Math.round(score * 1e5) / 1e5, decision, votes };
}

// when run as npm run jury-weights: compute and save the weights, and print the result on the 15 photos
if (process.argv[1]?.endsWith("jury-vote.ts")) {
  const wts = computeWeights("oracle/jury-votes.csv", process.env.LAPLACE === "1");
  writeFileSync("data/jury-weights.json", JSON.stringify(wts, null, 2));
  console.log("重み（ニッツァン・パルーシュ）");
  for (const m of wts.models) console.log(`  ${m.model.padEnd(24)} p=${m.p.toFixed(4)}  w=${m.w.toFixed(4)}  正規化=${m.normalized.toFixed(5)}`);

  const [head, ...lines] = readFileSync("oracle/jury-votes.csv", "utf8").trim().split("\n");
  const cols = head.split(",");
  let ok = 0, review = 0, wrongAuto = 0;
  console.log("\n写真ごとの判定（床上=1 / 床下=0 / 要確認=?）");
  for (const l of lines) {
    const r = l.split(",");
    const votes: Record<string, 0 | 1> = {};
    for (const m of wts.models) { const v = r[cols.indexOf(`${m.model}_vote`)]; if (v !== "") votes[m.model] = v === "1" ? 1 : 0; }
    const res = aggregate(votes, wts);
    const truth = r[cols.indexOf("truth_floor")];
    const mark = res.decision === "REVIEW" ? "?" : res.decision === "FLOOR" ? "1" : "0";
    if (res.decision === "REVIEW") review++;
    else if (mark === truth) ok++;
    else wrongAuto++;
    console.log(`  ${r[0].padEnd(12)} 正解 ${truth}  S=${res.score.toFixed(3)} → ${mark}`);
  }
  console.log(`\n自動判定で正解 ${ok} / 要確認 ${review} / 自動判定で誤り ${wrongAuto}（全${lines.length}枚）`);
  console.log("data/jury-weights.json に保存しました");
}
