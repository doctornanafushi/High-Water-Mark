// Accuracy check: judge photos whose true flood depth is known, and summarise the errors
//
// Setup:
//   oracle/images/      … put the photos here
//   oracle/labels.csv   … ground-truth labels (first line is the header)
//       file,true_depth_cm,above_floor
//       house01.jpg,120,true
//       house02.jpg,0,false      ← flooded below floor
//       house03.jpg,0,none       ← not a flood-damage photo (no damage)
//
// Run: npm run evaluate
// Output: oracle/results-<provider>-<model>.csv and a summary (mean error, category match, in-range rate)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getProvider, withRetry } from "./providers.js";
import { assess, categoryFromDepth, CATEGORY_LABEL, CATEGORY_RANK, type DamageCategory, type Judgement } from "./schema.js";

try {
  process.loadEnvFile(".env");
} catch {
  /* if there is no .env, use the environment variables as they are */
}

const DIR = "oracle";
const INTERVAL_MS = Number(process.env.INTERVAL_MS ?? 13000); // wait between photos for the free tier (5 requests/min)

const rows = readFileSync(join(DIR, "labels.csv"), "utf8")
  .trim()
  .split("\n")
  .slice(1)
  .filter((l) => l.trim() && !l.trim().startsWith("#")) // ignore empty lines and lines starting with #
  .map((l) => l.split(",").map((s) => s.trim()))
  .filter(([file, depth, above]) => {
    // skip rows with no ground truth yet (so a blank is not read as "0 cm, below floor")
    if (!depth || !above) {
      console.log(`  正解が未記入なのでスキップ: ${file}`);
      return false;
    }
    return true;
  })
  .map(([file, depth, above]) => {
    return { file, trueDepth: Number(depth), trueAbove: above === "true", trueNone: above === "none" };
  });

const provider = getProvider();
console.log(`${rows.length}枚を判定します (${provider.name} / ${provider.model})\n`);

// cache of judgements: when rerun, already-judged photos are not sent to the API again (saves the daily quota)
const cacheFile = join(DIR, `cache-${provider.name}-${provider.model}.json`);
const cache: Record<string, Judgement> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};

const out: string[] = [
  "file,true_cm,pred_cm,min_cm,max_cm,abs_err_cm,in_range,true_category,pred_category,category_match,lower_bound_safe,needs_review,level_source,confidence,reasons,evidence",
];
let sumErr = 0, catMatch = 0, inRange = 0, safe = 0, review = 0, done = 0;

let fromCacheLast = false; // no wait if the previous photo came from the cache
for (const r of rows) {
  fromCacheLast = false;
  try {
    let j = cache[r.file];
    const fromCache = !!j;
    fromCacheLast = fromCache;
    if (!j) {
      const t0 = Date.now();
      j = await withRetry(() => provider.judge(join(DIR, "images", r.file)));
      console.log(`  (${((Date.now() - t0) / 1000).toFixed(1)}秒)`);
      cache[r.file] = j;
      writeFileSync(cacheFile, JSON.stringify(cache, null, 2));
    }
    const err = Math.abs(j.depth_above_floor_cm - r.trueDepth);
    const within = r.trueDepth >= j.depth_min_cm && r.trueDepth <= j.depth_max_cm;
    const trueCat: DamageCategory = r.trueNone ? "NONE" : categoryFromDepth(r.trueDepth, r.trueAbove);
    const a = assess(j);
    const predCat = a.category;
    // "Would an advance on the lower bound overpay?"
    //   = stopped for review, OR the lower-bound category is not heavier than the true category
    const lowerSafe = a.needsReview || CATEGORY_RANK[a.lowerCategory] <= CATEGORY_RANK[trueCat];
    if (a.needsReview) review++;

    sumErr += err;
    if (trueCat === predCat) catMatch++;
    if (within) inRange++;
    if (lowerSafe) safe++;
    done++;

    console.log(
      `${r.file.padEnd(16)} 正解 ${String(r.trueDepth).padStart(4)}cm / 推定 ${String(j.depth_above_floor_cm).padStart(4)}cm` +
        ` (${j.depth_min_cm}〜${j.depth_max_cm})  ${CATEGORY_LABEL[trueCat]} → ${CATEGORY_LABEL[predCat]}  確信度 ${j.confidence}` +
        (a.needsReview ? `  [要確認: ${a.reasons.join(" / ")}]` : ""),
    );
    out.push(
      [r.file, r.trueDepth, j.depth_above_floor_cm, j.depth_min_cm, j.depth_max_cm, err, within, trueCat, predCat,
        trueCat === predCat, lowerSafe, a.needsReview, j.level_source, j.confidence,
        `"${a.reasons.join(" / ")}"`, `"${j.evidence.replace(/"/g, "'")}"`].join(","),
    );
  } catch (e) {
    console.log(`${r.file}: エラー ${(e as Error).message}`);
  }
  if (!fromCacheLast) await new Promise((res) => setTimeout(res, INTERVAL_MS));
}

const file = join(DIR, `results-${provider.name}-${provider.model}.csv`);
writeFileSync(file, out.join("\n"));
console.log(`\n===== 集計（${done}枚）=====`);
console.log(`平均絶対誤差      : ${(sumErr / done).toFixed(1)} cm`);
console.log(`区分の一致率      : ${((catMatch / done) * 100).toFixed(0)} %`);
console.log(`正解が推定範囲内  : ${((inRange / done) * 100).toFixed(0)} %`);
console.log(`下限が払いすぎにならない率: ${((safe / done) * 100).toFixed(0)} %  ← 先払いの安全性`);
console.log(`要確認に回った率  : ${((review / done) * 100).toFixed(0)} %`);
console.log(`詳細: ${file}`);
