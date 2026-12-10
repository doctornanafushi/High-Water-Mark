// Generate mock data (all fictional; no relation to real places or people)
//
//   Setting: the fictional city of Kawabe. 8×8 zones (one zone = 200 m square).
//         A river flows from top-left to bottom-right; the levee breaks near zone (2,2).
//
//   Output (saved to data/):
//     area.json      … per zone: elevation (DEM) and satellite-SAR flood fraction; the river gauge peak
//     reports.json   … geotagged reports from residents (as if judged by the photo AI)
//     residents.json … mock resident register (stands in for digital ID: ID, address, zone, XRPL wallet)
//
// The random seed is fixed, so every run produces the same data.
import { writeFileSync, mkdirSync } from "node:fs";

const SEED = 20261210;
const N = 8;            // 8×8 zones
const CELL_M = 200;     // zone side length (m)
const BREACH = { row: 2, col: 2 }; // levee breach point
const GAUGE_PEAK_M = 12.4;         // gauge peak water level (elevation, m)
const WSE_SLOPE = 0.0012;          // how fast the water surface drops with distance from the breach (m/m)

// reproducible random numbers (mulberry32)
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
  id: string;          // e.g. "Z-2-3"
  row: number;
  col: number;
  dem_m: number;       // ground elevation
  sar_flood_frac: number; // fraction of pixels the satellite SAR classed as water, 0–1
}

// --- Elevation: lower near the river (the diagonal), higher further away ---
const cells: Cell[] = [];
for (let r = 0; r < N; r++) {
  for (let c = 0; c < N; c++) {
    const distRiver = Math.abs(r - c) / Math.SQRT2; // distance from the diagonal (in zones)
    const dem = 10.2 + 0.55 * distRiver + 0.15 * (r + c) / 2 + (rand() - 0.5) * 0.4;
    cells.push({ id: `Z-${r}-${c}`, row: r, col: c, dem_m: round(dem), sar_flood_frac: 0 });
  }
}

// --- Satellite SAR: dry if above the actual water surface (estimated from the gauge); add some noise and misses ---
for (const cell of cells) {
  const dist = Math.hypot(cell.row - BREACH.row, cell.col - BREACH.col) * CELL_M;
  const wse = GAUGE_PEAK_M - WSE_SLOPE * dist;
  const depth = wse - cell.dem_m;
  let frac = depth > 0.5 ? 0.85 + rand() * 0.15 : depth > 0 ? 0.3 + rand() * 0.4 : rand() * 0.1;
  // SAR can miss water in dense housing (building shadow, double bounce)
  if (cell.id === "Z-3-4" || cell.id === "Z-1-3") frac = 0.15 + rand() * 0.1;
  cell.sar_flood_frac = round(frac);
}

// --- Geotagged reports (as if judged by the photo AI; depth above floor in cm) ---
const reports = [
  { id: "R-01", cell: "Z-2-2", floor_depth_cm: 150, confidence: 0.85 },
  { id: "R-02", cell: "Z-2-3", floor_depth_cm: 120, confidence: 0.8 },
  { id: "R-03", cell: "Z-3-3", floor_depth_cm: 80, confidence: 0.8 },
  { id: "R-04", cell: "Z-3-4", floor_depth_cm: 60, confidence: 0.7 }, // a zone the SAR missed
  { id: "R-05", cell: "Z-4-4", floor_depth_cm: 30, confidence: 0.6 },
  { id: "R-06", cell: "Z-5-5", floor_depth_cm: 0, confidence: 0.8 },
];

// --- Mock resident register (digital ID) ---
// residents whose wallet is "victim" map to the victim account used by the earlier scripts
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
