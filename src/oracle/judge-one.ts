// Judge one photo and print the result
//   npm run judge -- oracle/images/sample.jpg
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { getProvider, withRetry } from "./providers.js";
import { assess, CATEGORY_LABEL } from "./schema.js";

try {
  process.loadEnvFile(".env");
} catch {
  /* if there is no .env, use the environment variables as they are */
}

const path = process.argv[2];
if (!path) {
  console.log("使い方: npm run judge -- <画像ファイル>");
  process.exit(1);
}

const provider = getProvider();
console.log(`判定中… (${provider.name} / ${provider.model})`);
const j = await withRetry(() => provider.judge(path));

// hash to detect reuse of the same photo
const sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");

console.log(JSON.stringify(j, null, 2));
const a = assess(j);
console.log("\n--- 区分の変換（AIではなく公式基準のルールで計算）---");
console.log(`推定値 ${j.depth_above_floor_cm}cm → ${CATEGORY_LABEL[a.category]}`);
console.log(`下限   ${j.depth_min_cm}cm → ${CATEGORY_LABEL[a.lowerCategory]}（先払いはこちらを基準にする）`);
console.log(a.needsReview ? `要確認: ${a.reasons.join(" / ")}` : "要確認なし");
for (const n of a.notes) console.log(`参考: ${n}`);
console.log(`画像ハッシュ: ${sha256}`);
