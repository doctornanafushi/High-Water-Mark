// ステップ9：受給資格の検証（被害オラクル ＋ IDブリッジ）
//   1. 模擬データからゾーンごとの被害スコアを計算して、地図を表示
//   2. スコアのハッシュを、オラクル口座からチェーンに刻む（後から書き換えられないように）
//   3. いろいろな申請を判定する
//        A 本物の被災者（3つの情報源が一致）          → 50%先払い
//        B 衛星SARが見逃したゾーンの被災者（2つ一致）  → 30%先払い
//        C 浸水していない高台の住民が、他人の浸水写真で申請 → 却下
//        D 他人の住所で申請                             → 却下
//        E 本人だが、登録していない口座への振込を要求    → 却下
//        F 鉄筋5階建ての住民                            → 要確認（本調査へ）
//        G 本物の住民だが、浸水していない家の写真        → 要確認（不正・誤提出）
//        H 床上か微妙な写真 → 陪審の投票が0.5付近         → 要確認（人の確認へ）
//        I 床上か微妙な写真 → 陪審が床上と判断             → 先払い
//   4. 結果を data/eligibility.json に保存（次のルールエンジンで使う）
//
//   NO_CHAIN=1 npm run eligibility で、チェーンに刻む部分を飛ばせる
import { writeFileSync } from "node:fs";
import { convertStringToHex, type AccountSet } from "xrpl";
import { connect, loadWallet, addWallets, hasWallet, assertSuccess } from "./common.js";
import { scoreZones, printMap } from "./eligibility/zones.js";
import { loadResidents } from "./eligibility/id-bridge.js";
import { decide, needsJury, type Decision } from "./eligibility/decide.js";
import { aggregate, loadWeights, type JuryResult } from "./oracle/jury-vote.js";
import { CATEGORY_LABEL, type Judgement } from "./oracle/schema.js";

// --- 1. 被害スコア ---
const { disasterId, zones, hash } = scoreZones();
console.log(`災害 ${disasterId} のゾーン別 被害区分（衛星SAR・水理モデル・住民報告を統合）`);
printMap(zones);
console.log(`スコアのハッシュ: ${hash}\n`);

// --- 2. チェーンに刻む ---
if (!process.env.NO_CHAIN) {
  const client = await connect();
  let oracle;
  if (hasWallet("oracle")) oracle = loadWallet("oracle");
  else {
    oracle = (await client.fundWallet()).wallet;
    addWallets({ oracle });
    console.log(`oracle 口座を作成しました: ${oracle.address}`);
  }
  // 何も変えない AccountSet に Memo を付けて、ハッシュだけを記録する
  const tx: AccountSet = {
    TransactionType: "AccountSet",
    Account: oracle.address,
    Memos: [{
      Memo: {
        MemoType: convertStringToHex("oracle/zone-scores/v1"),
        MemoData: convertStringToHex(JSON.stringify({ disaster: disasterId, sha256: hash })),
      },
    }],
  };
  assertSuccess(await client.submitAndWait(tx, { wallet: oracle, autofill: true }), "スコアのハッシュを記録");
  await client.disconnect();
  console.log("");
}

// --- 3. 申請の判定 ---
const residents = loadResidents();
const VICTIM = hasWallet("victim") ? loadWallet("victim").address : "rVICTIM_PLACEHOLDER";
const OTHER = hasWallet("municipal") ? loadWallet("municipal").address : "rOTHER_PLACEHOLDER";
const walletOf = (w: string) => (w === "victim" ? VICTIM : null);

// 写真の判定結果（実際の写真判定の結果をもとにした値。npm run judge の出力に差し替えられる）
const photo = (depth: number, min: number, max: number, conf: number, src: Judgement["level_source"] = "water_mark"): Judgement => ({
  is_flood_damage_photo: true, scene: "indoor", water_above_floor: depth > 0, level_source: src,
  depth_above_floor_cm: depth, depth_min_cm: min, depth_max_cm: max, confidence: conf,
  reference_objects: ["襖", "コンセント"], evidence: "（模擬）",
});
const noFlood: Judgement = {
  is_flood_damage_photo: false, scene: "outdoor", water_above_floor: false, level_source: "none",
  depth_above_floor_cm: 0, depth_min_cm: 0, depth_max_cm: 0, confidence: 0, reference_objects: [], evidence: "（模擬）",
};

const r = (id: string) => residents.find((x) => x.id === id)!;
// 陪審の投票（5モデルの実際の判定結果。H は pic13、I は pic1 の投票）
const weights = loadWeights();
const juryH = aggregate({ "gemini-3.8-flash": 1, "gemini-3.6-flash": 1, "gemini-3.5-flash-lite": 0, "gemma-4-31b-it": 1, "claude-sonnet-5-5": 0 }, weights);
const juryI = aggregate({ "gemini-3.8-flash": 1, "gemini-3.6-flash": 1, "gemini-3.5-flash-lite": 0, "gemma-4-31b-it": 1, "claude-sonnet-5-5": 1 }, weights);
const borderline = photo(10, 0, 30, 0.6, "water_mark");

const cases: { label: string; claim: { id: string; claimed_address: string; wallet: string }; photo: Judgement | null; jury?: JuryResult }[] = [
  { label: "A 本物の被災者",                 claim: { id: "MOCK-0001", claimed_address: r("MOCK-0001").address, wallet: VICTIM }, photo: photo(130, 110, 150, 0.85) },
  { label: "B SARが見逃したゾーン",           claim: { id: "MOCK-0003", claimed_address: r("MOCK-0003").address, wallet: VICTIM }, photo: photo(60, 40, 80, 0.75) },
  { label: "C 高台の住民が他人の写真で申請",   claim: { id: "MOCK-0004", claimed_address: r("MOCK-0004").address, wallet: VICTIM }, photo: photo(130, 110, 150, 0.85) },
  { label: "D 他人の住所で申請",               claim: { id: "MOCK-0002", claimed_address: r("MOCK-0001").address, wallet: VICTIM }, photo: photo(120, 100, 140, 0.8) },
  { label: "E 登録外の口座への振込を要求",     claim: { id: "MOCK-0001", claimed_address: r("MOCK-0001").address, wallet: OTHER },  photo: photo(130, 110, 150, 0.85) },
  { label: "F 鉄筋5階建ての住民",             claim: { id: "MOCK-0005", claimed_address: r("MOCK-0005").address, wallet: VICTIM }, photo: photo(30, 10, 50, 0.6) },
  { label: "G 浸水していない家の写真",         claim: { id: "MOCK-0001", claimed_address: r("MOCK-0001").address, wallet: VICTIM }, photo: noFlood },
  { label: "H 微妙な写真・陪審が割れる",       claim: { id: "MOCK-0001", claimed_address: r("MOCK-0001").address, wallet: VICTIM }, photo: borderline, jury: juryH },
  { label: "I 微妙な写真・陪審が床上",         claim: { id: "MOCK-0001", claimed_address: r("MOCK-0001").address, wallet: VICTIM }, photo: borderline, jury: juryI },
];
// デモでは Testnet の口座が1つしかないので、B・C・F の住民も victim 口座を登録口座として扱う
for (const res of residents) if (["MOCK-0003", "MOCK-0004", "MOCK-0005"].includes(res.id)) res.wallet = "victim";

const results: (Decision & { label: string })[] = [];
for (const c of cases) {
  // 1枚の判定で決めきれない写真だけ陪審に回す
  const jury = c.photo && needsJury(c.photo) ? c.jury : undefined;
  const d = decide(c.claim, c.photo, zones, residents, walletOf, jury);
  results.push({ label: c.label, ...d });
  const head = d.decision === "ADVANCE" ? `先払い ${d.ratio * 100}%（${CATEGORY_LABEL[d.advanceCategory!]}基準）` : d.decision === "REVIEW" ? "要確認" : "却下";
  console.log(`${c.label.padEnd(20, "　")} → ${head}${d.zone ? `  [${d.zone} 一致${d.agree ?? "-"}]` : ""}`);
  for (const reason of d.reasons) console.log(`      ・${reason}`);
}

writeFileSync("data/eligibility.json", JSON.stringify({ disasterId, zoneHash: hash, results }, null, 2));
console.log("\ndata/eligibility.json に保存しました");
