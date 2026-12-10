// Step 9: eligibility (damage oracle + ID bridge)
//   1. compute a damage score per zone from the mock data and print the map
//   2. anchor the score hash on-chain from the oracle account (so it cannot be rewritten later)
//   3. decide a set of claims
//        A genuine victim (3 sources agree)                      → 50% advance
//        B victim in a zone the satellite SAR missed (2 agree)   → 30% advance
//        C resident of dry high ground using someone else's flood photo → reject
//        D claim with someone else's address                    → reject
//        E real person, but asks to be paid to an unregistered wallet → reject
//        F resident of a 5-storey RC building                   → review (field survey)
//        G real resident, but a photo of a house that was not flooded → review (fraud or mistake)
//        H borderline above-floor photo → jury vote near 0.5    → review (human check)
//        I borderline above-floor photo → jury says above floor → advance
//   4. save the results to data/eligibility.json (used by the rule engine next)
//
//   NO_CHAIN=1 npm run eligibility skips the on-chain anchoring
import { writeFileSync } from "node:fs";
import { convertStringToHex, type AccountSet } from "xrpl";
import { connect, loadWallet, addWallets, hasWallet, assertSuccess } from "./common.js";
import { scoreZones, printMap } from "./eligibility/zones.js";
import { loadResidents } from "./eligibility/id-bridge.js";
import { decide, needsJury, type Decision } from "./eligibility/decide.js";
import { aggregate, loadWeights, type JuryResult } from "./oracle/jury-vote.js";
import { CATEGORY_LABEL, type Judgement } from "./oracle/schema.js";

// --- 1. Damage scores ---
const { disasterId, zones, hash } = scoreZones();
console.log(`災害 ${disasterId} のゾーン別 被害区分（衛星SAR・水理モデル・住民報告を統合）`);
printMap(zones);
console.log(`スコアのハッシュ: ${hash}\n`);

// --- 2. Anchor on-chain ---
if (!process.env.NO_CHAIN) {
  const client = await connect();
  let oracle;
  if (hasWallet("oracle")) oracle = loadWallet("oracle");
  else {
    oracle = (await client.fundWallet()).wallet;
    addWallets({ oracle });
    console.log(`oracle 口座を作成しました: ${oracle.address}`);
  }
  // an AccountSet that changes nothing, carrying only the hash in a Memo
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

// --- 3. Decide the claims ---
const residents = loadResidents();
const VICTIM = hasWallet("victim") ? loadWallet("victim").address : "rVICTIM_PLACEHOLDER";
const OTHER = hasWallet("municipal") ? loadWallet("municipal").address : "rOTHER_PLACEHOLDER";
const walletOf = (w: string) => (w === "victim" ? VICTIM : null);

// photo judgements (based on real model outputs; can be replaced by the output of npm run judge)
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
// jury votes (real outputs of the 5 models; H uses pic13, I uses pic1)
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
// the demo has only one Testnet victim account, so residents B, C and F use the victim account as their registered wallet
for (const res of residents) if (["MOCK-0003", "MOCK-0004", "MOCK-0005"].includes(res.id)) res.wallet = "victim";

const results: (Decision & { label: string })[] = [];
for (const c of cases) {
  // only photos a single model cannot settle go to the jury
  const jury = c.photo && needsJury(c.photo) ? c.jury : undefined;
  const d = decide(c.claim, c.photo, zones, residents, walletOf, jury);
  results.push({ label: c.label, ...d });
  const head = d.decision === "ADVANCE" ? `先払い ${d.ratio * 100}%（${CATEGORY_LABEL[d.advanceCategory!]}基準）` : d.decision === "REVIEW" ? "要確認" : "却下";
  console.log(`${c.label.padEnd(20, "　")} → ${head}${d.zone ? `  [${d.zone} 一致${d.agree ?? "-"}]` : ""}`);
  for (const reason of d.reasons) console.log(`      ・${reason}`);
}

writeFileSync("data/eligibility.json", JSON.stringify({ disasterId, zoneHash: hash, results }, null, 2));
console.log("\ndata/eligibility.json に保存しました");
