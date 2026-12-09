// 陪審（複数モデルの多数決）用のデータ集め
//
//   oracle/labels.csv の写真を、複数のモデルで判定して「床上か床下か」の投票表を作る。
//   統計（各モデルの正答率 p_i、誤りの相関、ニッツァン・パルーシュの重み、ポアソン二項分布の理論値）は
//   この表から自分で計算する。
//
//   使うモデルは .env の JURY_MODELS で指定（カンマ区切り、"プロバイダ:モデル名"）
//     例) JURY_MODELS=gemini:gemini-3.8-flash,gemini:gemini-3.6-flash,gemini:gemini-3.5-flash-lite,gemma:gemma-4-31b-it,claude:claude-sonnet-5-5
//
//   判定結果は evaluate と同じキャッシュ（oracle/cache-<プロバイダ>-<モデル>.json）を使うので、
//   evaluate で判定済みの写真はAPIを呼ばない。
//
//   出力：oracle/jury-votes.csv
//     file, truth_floor(正解: 床上=1 / 床下・被害なし=0), 各モデルの vote(床上=1/床下=0), depth, min, conf
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getProvider, withRetry } from "./providers.js";
import type { Judgement } from "./schema.js";

try { process.loadEnvFile(".env"); } catch { /* なくてもよい */ }

const DIR = "oracle";
const INTERVAL_MS = Number(process.env.INTERVAL_MS ?? 1500);
const specs = (process.env.JURY_MODELS ??
  "gemini:gemini-3.8-flash,gemini:gemini-3.6-flash,gemini:gemini-3.5-flash-lite,gemma:gemma-4-31b-it,claude:claude-sonnet-5-5")
  .split(",").map((s) => s.trim()).filter(Boolean);

const rows = readFileSync(join(DIR, "labels.csv"), "utf8").trim().split("\n").slice(1)
  .filter((l) => l.trim() && !l.trim().startsWith("#"))
  .map((l) => l.split(",").map((s) => s.trim()))
  .filter(([, d, a]) => d && a)
  .map(([file, , above]) => ({ file, truth: above === "true" ? 1 : 0 }));

// 床上と判定したか（被害なしの写真は床下扱い）
const vote = (j: Judgement) => (j.is_flood_damage_photo && j.water_above_floor && j.depth_above_floor_cm > 0 ? 1 : 0);

const columns: { label: string; results: Record<string, Judgement | null> }[] = [];

for (const spec of specs) {
  let provider;
  try { provider = getProvider(spec); } catch (e) {
    console.log(`${spec}: 使えません（${(e as Error).message}）→ 飛ばします`);
    continue;
  }
  const label = provider.model.replace(/[^a-zA-Z0-9.-]/g, "_");
  const cacheFile = join(DIR, `cache-${provider.name}-${provider.model}.json`);
  const cache: Record<string, Judgement> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};
  const results: Record<string, Judgement | null> = {};
  console.log(`\n${provider.name} / ${provider.model}`);

  for (const r of rows) {
    if (cache[r.file]) { results[r.file] = cache[r.file]; continue; }
    try {
      const t0 = Date.now();
      const j = await withRetry(() => provider!.judge(join(DIR, "images", r.file)));
      cache[r.file] = j;
      writeFileSync(cacheFile, JSON.stringify(cache, null, 2));
      results[r.file] = j;
      console.log(`  ${r.file.padEnd(12)} vote=${vote(j)} depth=${j.depth_above_floor_cm} (${((Date.now() - t0) / 1000).toFixed(1)}秒)`);
    } catch (e) {
      results[r.file] = null;
      console.log(`  ${r.file.padEnd(12)} エラー: ${(e as Error).message.slice(0, 100)}`);
    }
    await new Promise((res) => setTimeout(res, INTERVAL_MS));
  }
  columns.push({ label, results });
}

// --- 投票表を書き出す ---
const header = ["file", "truth_floor", ...columns.flatMap((c) => [`${c.label}_vote`, `${c.label}_depth`, `${c.label}_min`, `${c.label}_conf`])];
const lines = [header.join(",")];
for (const r of rows) {
  const cells: (string | number)[] = [r.file, r.truth];
  for (const c of columns) {
    const j = c.results[r.file];
    cells.push(j ? vote(j) : "", j ? j.depth_above_floor_cm : "", j ? j.depth_min_cm : "", j ? j.confidence : "");
  }
  lines.push(cells.join(","));
}
writeFileSync(join(DIR, "jury-votes.csv"), lines.join("\n"));

// --- 確認用に、投票だけの表を表示（統計は自分で計算する）---
console.log("\n投票（1=床上 / 0=床下・被害なし / -=エラー）");
console.log(["file".padEnd(12), "正解", ...columns.map((_, i) => `M${i + 1}`)].join(" "));
for (const r of rows) {
  console.log([r.file.padEnd(12), `  ${r.truth} `, ...columns.map((c) => { const j = c.results[r.file]; return j ? ` ${vote(j)}` : " -"; })].join(" "));
}
columns.forEach((c, i) => console.log(`M${i + 1} = ${c.label}`));
console.log(`\noracle/jury-votes.csv に保存しました`);
