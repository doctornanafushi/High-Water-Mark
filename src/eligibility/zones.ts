// Per-zone damage score (data fusion)
//
//   Inputs: elevation (DEM), satellite SAR, river gauge, resident reports
//   Steps:
//     1. estimate each zone's water-surface elevation from the gauge peak (dropping with distance from the breach)
//     2. water surface − ground elevation = depth above ground
//     3. depth above ground − foundation height (50 cm) = depth above floor (hydraulic-model estimate)
//     4. if residents reported (photo AI), take a confidence-weighted average
//     5. count how many of the 3 sources (SAR, hydraulic model, reports) say "flooded"
//   Output per zone: depth above floor, category, number of agreeing sources
//
// The category uses the same Cabinet Office criteria as the photo judgement (categoryFromDepth).
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { categoryFromDepth, type DamageCategory } from "../oracle/schema.js";

export const FOUNDATION_CM = 50; // typical foundation height of a wooden house (the floor sits about this far above the ground)
const SAR_THRESHOLD = 0.5;       // SAR flood fraction at or above this counts as "flooded"

interface Area {
  disaster_id: string;
  grid: { n: number; cell_m: number };
  gauge: { cell: string; peak_level_m: number; wse_slope_m_per_m: number };
  cells: { id: string; row: number; col: number; dem_m: number; sar_flood_frac: number }[];
}
interface Report { id: string; cell: string; floor_depth_cm: number; confidence: number }

export interface ZoneScore {
  id: string;
  dem_m: number;
  sar_flood_frac: number;
  model_ground_depth_cm: number; // hydraulic model: depth above ground
  model_floor_depth_cm: number;  // hydraulic model: depth above floor
  report_count: number;
  fused_floor_depth_cm: number;  // fused depth above floor
  category: DamageCategory;
  sources: { sar: boolean; model: boolean; reports: boolean | null }; // null = no reports
  agree: number;                 // number of sources saying "flooded"
}

export function loadArea() {
  const area: Area = JSON.parse(readFileSync("data/area.json", "utf8"));
  const reports: Report[] = JSON.parse(readFileSync("data/reports.json", "utf8"));
  return { area, reports };
}

export function scoreZones(): { disasterId: string; zones: ZoneScore[]; hash: string } {
  const { area, reports } = loadArea();
  const [gr, gc] = area.gauge.cell.split("-").slice(1).map(Number);

  const zones = area.cells.map((cell): ZoneScore => {
    // 1–3. Hydraulic model
    const dist = Math.hypot(cell.row - gr, cell.col - gc) * area.grid.cell_m;
    const wse = area.gauge.peak_level_m - area.gauge.wse_slope_m_per_m * dist;
    const ground = Math.max(0, Math.round((wse - cell.dem_m) * 100));
    const modelFloor = Math.max(0, ground - FOUNDATION_CM);

    // 4. Fuse with reports (model weight 0.5, weighted average with report confidence)
    const rs = reports.filter((r) => r.cell === cell.id);
    const wSum = 0.5 + rs.reduce((s, r) => s + r.confidence, 0);
    const fused = rs.length
      ? Math.round((0.5 * modelFloor + rs.reduce((s, r) => s + r.confidence * r.floor_depth_cm, 0)) / wSum)
      : modelFloor;

    // 5. Source agreement
    const sources = {
      sar: cell.sar_flood_frac >= SAR_THRESHOLD,
      model: modelFloor > 0,
      reports: rs.length ? rs.some((r) => r.floor_depth_cm > 0) : null,
    };
    const agree = [sources.sar, sources.model, sources.reports].filter((x) => x === true).length;

    return {
      id: cell.id,
      dem_m: cell.dem_m,
      sar_flood_frac: cell.sar_flood_frac,
      model_ground_depth_cm: ground,
      model_floor_depth_cm: modelFloor,
      report_count: rs.length,
      fused_floor_depth_cm: fused,
      category: categoryFromDepth(fused, fused > 0),
      sources,
      agree,
    };
  });

  // hash of the whole result; once anchored on-chain, the scores cannot be rewritten later
  const hash = createHash("sha256").update(JSON.stringify(zones)).digest("hex");
  return { disasterId: area.disaster_id, zones, hash };
}

// print the 8×8 map as text (first letter of each category)
export function printMap(zones: ZoneScore[], n = 8) {
  const mark: Record<DamageCategory, string> = { ZENKAI: "全", DAIKIBO: "大", CHUKIBO: "中", HANKAI: "半", ICHIBU: "・", NONE: "　" };
  console.log("   " + Array.from({ length: n }, (_, c) => ` ${c} `).join(""));
  for (let r = 0; r < n; r++) {
    const row = zones.filter((z) => z.id.startsWith(`Z-${r}-`)).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    console.log(` ${r} ` + row.map((z) => ` ${mark[z.category]}`).join(""));
  }
  console.log("   全=全壊 大=大規模半壊 中=中規模半壊 半=半壊 ・=床下浸水以下");
}
