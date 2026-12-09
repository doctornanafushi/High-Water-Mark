// 模擬データを作る（すべて架空。実在の地名・人物とは無関係）
//
//   舞台：架空の「かわべ市」。8×8 のゾーン（1ゾーン = 200m 四方）。
//         左上から右下へ川が流れていて、ゾーン (2,2) 付近で堤防が決壊した想定。
//
//   作るもの（data/ に保存）：
//     area.json      … ゾーンごとの 標高(DEM) と 衛星SARの浸水判定率、河川水位計の最高水位
//     reports.json   … 住民が送った位置情報つき報告（写真AI判定の結果を想定）
//     residents.json … 模擬の住民台帳（デジタルIDに相当。IDと住所とゾーンとXRPL口座の対応）
//
// 乱数は種（SEED）を固定しているので、何度実行しても同じデータになる。
import { writeFileSync, mkdirSync } from "node:fs";

const SEED = 20261210;
const N = 8;            // 8×8 ゾーン
const CELL_M = 200;     // 1ゾーンの一辺 (m)
const BREACH = { row: 2, col: 2 }; // 堤防決壊地点
const GAUGE_PEAK_M = 12.4;         // 水位計の最高水位（標高 m）
const WSE_SLOPE = 0.0012;          // 決壊点から離れるほど水面が下がる割合 (m/m)

// 再現できる乱数（mulberry32）
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(SEED);
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export interface Cell {
  id: string;          // 例 "Z-2-3"
  row: number;
  col: number;
  dem_m: number;       // 地面の標高
  sar_flood_frac: number; // 衛星SARで「水」と判定された画素の割合 0〜1
}

// --- 標高：川（対角線）に近いほど低く、離れるほど高い ---
const cells: Cell[] = [];
for (let r = 0; r < N; r++) {
  for (let c = 0; c < N; c++) {
    const distRiver = Math.abs(r - c) / Math.SQRT2; // 対角線からの距離（ゾーン単位）
    const dem = 10.2 + 0.55 * distRiver + 0.15 * (r + c) / 2 + (rand() - 0.5) * 0.4;
    cells.push({ id: `Z-${r}-${c}`, row: r, col: c, dem_m: round(dem), sar_flood_frac: 0 });
  }
}

// --- 衛星SAR：実際の水面（水位計から推定）より上なら乾いている。ノイズと見逃しを少し入れる ---
for (const cell of cells) {
  const dist = Math.hypot(cell.row - BREACH.row, cell.col - BREACH.col) * CELL_M;
  const wse = GAUGE_PEAK_M - WSE_SLOPE * dist;
  const depth = wse - cell.dem_m;
  let frac = depth > 0.5 ? 0.85 + rand() * 0.15 : depth > 0 ? 0.3 + rand() * 0.4 : rand() * 0.1;
  // 住宅密集地ではSARが水を見逃すことがある（建物の影・二重反射）
  if (cell.id === "Z-3-4" || cell.id === "Z-1-3") frac = 0.15 + rand() * 0.1;
  cell.sar_flood_frac = round(frac);
}

// --- 位置情報つき報告（写真AIの判定結果を想定。床上浸水深 cm）---
const reports = [
  { id: "R-01", cell: "Z-2-2", floor_depth_cm: 150, confidence: 0.85 },
  { id: "R-02", cell: "Z-2-3", floor_depth_cm: 120, confidence: 0.8 },
  { id: "R-03", cell: "Z-3-3", floor_depth_cm: 80, confidence: 0.8 },
  { id: "R-04", cell: "Z-3-4", floor_depth_cm: 60, confidence: 0.7 }, // SARが見逃したゾーン
  { id: "R-05", cell: "Z-4-4", floor_depth_cm: 30, confidence: 0.6 },
  { id: "R-06", cell: "Z-5-5", floor_depth_cm: 0, confidence: 0.8 },
];

// --- 模擬の住民台帳（デジタルID）---
// wallet が "victim" の人は、これまでのスクリプトで使ってきた被災者口座に対応づける
const residents = [
  { id: "MOCK-0001", name: "川辺 一郎（架空）", address: "かわべ市中町2-2-1", cell: "Z-2-2", household: 3, building: "wood_2f", wallet: "victim" },
  { id: "MOCK-0002", name: "川辺 花子（架空）", address: "かわべ市中町2-3-5", cell: "Z-2-3", household: 2, building: "wood_2f", wallet: null },
  { id: "MOCK-0003", name: "堤 次郎（架空）",   address: "かわべ市東町3-4-2", cell: "Z-3-4", household: 1, building: "wood_1f", wallet: null },
  { id: "MOCK-0004", name: "丘上 三郎（架空）", address: "かわべ市丘町0-6-8", cell: "Z-0-6", household: 4, building: "wood_2f", wallet: null },
  { id: "MOCK-0005", name: "中野 四郎（架空）", address: "かわべ市中町4-4-3", cell: "Z-4-4", household: 2, building: "rc_5f",   wallet: null },
];

mkdirSync("data", { recursive: true });
writeFileSync("data/area.json", JSON.stringify({
  note: "すべて架空の模擬データ",
  city: "かわべ市（架空）",
  disaster_id: "KUMA2026",
  grid: { n: N, cell_m: CELL_M },
  gauge: { id: "G-01", cell: `Z-${BREACH.row}-${BREACH.col}`, peak_level_m: GAUGE_PEAK_M, wse_slope_m_per_m: WSE_SLOPE },
  cells,
}, null, 2));
writeFileSync("data/reports.json", JSON.stringify(reports, null, 2));
writeFileSync("data/residents.json", JSON.stringify(residents, null, 2));

console.log(`data/area.json（${cells.length}ゾーン） / data/reports.json（${reports.length}件） / data/residents.json（${residents.length}人）を作成しました`);
