// ゾーンごとの被害スコア（データの統合）
//
//   入力：標高(DEM)・衛星SAR・河川水位計・住民の報告
//   手順：
//     1. 水位計の最高水位から、各ゾーンの水面の標高を推定（決壊点から離れるほど下がる）
//     2. 水面 − 標高 = 地面からの浸水深
//     3. 地面からの浸水深 − 基礎の高さ(50cm) = 床上浸水深（水理モデルの推定）
//     4. 住民の報告（写真AI）があれば、確信度で重みをつけて平均する
//     5. 3つの情報源（SAR・水理モデル・報告）がそれぞれ「浸水あり」と言っているかを数える
//   出力：ゾーンごとの 床上浸水深・区分・情報源の一致数
//
// 区分は写真判定と同じく、内閣府の基準（categoryFromDepth）で決める。
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { categoryFromDepth, type DamageCategory } from "../oracle/schema.js";

export const FOUNDATION_CM = 50; // 一般的な木造住宅の基礎の高さ（床面は地面からこのくらい上）
const SAR_THRESHOLD = 0.5;       // SARの浸水判定率がこれ以上なら「浸水あり」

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
  model_ground_depth_cm: number; // 水理モデル：地面からの浸水深
  model_floor_depth_cm: number;  // 水理モデル：床上浸水深
  report_count: number;
  fused_floor_depth_cm: number;  // 統合後の床上浸水深
  category: DamageCategory;
  sources: { sar: boolean; model: boolean; reports: boolean | null }; // null = 報告なし
  agree: number;                 // 「浸水あり」と言っている情報源の数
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
    // 1〜3. 水理モデル
    const dist = Math.hypot(cell.row - gr, cell.col - gc) * area.grid.cell_m;
    const wse = area.gauge.peak_level_m - area.gauge.wse_slope_m_per_m * dist;
    const ground = Math.max(0, Math.round((wse - cell.dem_m) * 100));
    const modelFloor = Math.max(0, ground - FOUNDATION_CM);

    // 4. 報告と統合（モデルの重みは0.5として、報告の確信度と加重平均）
    const rs = reports.filter((r) => r.cell === cell.id);
    const wSum = 0.5 + rs.reduce((s, r) => s + r.confidence, 0);
    const fused = rs.length
      ? Math.round((0.5 * modelFloor + rs.reduce((s, r) => s + r.confidence * r.floor_depth_cm, 0)) / wSum)
      : modelFloor;

    // 5. 情報源の一致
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

  // 結果全体のハッシュ。これをチェーンに刻めば、後からスコアを書き換えられない
  const hash = createHash("sha256").update(JSON.stringify(zones)).digest("hex");
  return { disasterId: area.disaster_id, zones, hash };
}

// 8×8 の地図を文字で表示する（区分の頭文字）
export function printMap(zones: ZoneScore[], n = 8) {
  const mark: Record<DamageCategory, string> = { ZENKAI: "全", DAIKIBO: "大", CHUKIBO: "中", HANKAI: "半", ICHIBU: "・", NONE: "　" };
  console.log("   " + Array.from({ length: n }, (_, c) => ` ${c} `).join(""));
  for (let r = 0; r < n; r++) {
    const row = zones.filter((z) => z.id.startsWith(`Z-${r}-`)).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    console.log(` ${r} ` + row.map((z) => ` ${mark[z.category]}`).join(""));
  }
  console.log("   全=全壊 大=大規模半壊 中=中規模半壊 半=半壊 ・=床下浸水以下");
}
