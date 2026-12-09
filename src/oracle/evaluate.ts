// 精度の検証：正解の浸水深が分かっている写真をまとめて判定し、誤差を集計する
//
// 準備：
//   oracle/images/      … 写真を置く
//   oracle/labels.csv   … 正解ラベル（1行目は見出し）
//       file,true_depth_cm,above_floor
//       house01.jpg,120,true
//       house02.jpg,0,false      ← 床下浸水
//       house03.jpg,0,none       ← 浸水被害の写真ではない（被害なし）
//
// 実行：npm run evaluate
// 結果：oracle/results-<プロバイダ>-<モデル>.csv と、画面に集計（平均誤差・区分の一致率・範囲に入った率）
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getProvider, withRetry } from "./providers.js";
import { assess, categoryFromDepth, CATEGORY_LABEL, CATEGORY_RANK, type DamageCategory, type Judgement } from "./schema.js";

try {
  process.loadEnvFile(".env");
} catch {
  /* .env がなければ環境変数をそのまま使う */
}

const DIR = "oracle";
const INTERVAL_MS = Number(process.env.INTERVAL_MS ?? 13000); // 無料枠（1分5回）向けに1枚ごとに待つ

const rows = readFileSync(join(DIR, "labels.csv"), "utf8")
  .trim()
  .split("\n")
  .slice(1)
  .filter((l) => l.trim() && !l.trim().startsWith("#")) // 空行と # で始まる行は無視
  .map((l) => l.split(",").map((s) => s.trim()))
  .filter(([file, depth, above]) => {
    // 正解がまだ書かれていない行は飛ばす（空欄を「0cm・床下」と誤解しないため）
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

// 判定結果のキャッシュ。途中で止めても、やり直すときは判定済みの写真をAPIに送らない（1日の上限の節約）
const cacheFile = join(DIR, `cache-${provider.name}-${provider.model}.json`);
const cache: Record<string, Judgement> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};

const out: string[] = [
  "file,true_cm,pred_cm,min_cm,max_cm,abs_err_cm,in_range,true_category,pred_category,category_match,lower_bound_safe,needs_review,level_source,confidence,reasons,evidence",
];
let sumErr = 0, catMatch = 0, inRange = 0, safe = 0, review = 0, done = 0;

let fromCacheLast = false; // 直前の写真がキャッシュ済みなら待たない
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
    // 「下限で先払いしたら払いすぎにならないか」
    //   = 要確認で止まる、または 下限の区分が正解の区分より重くない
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
