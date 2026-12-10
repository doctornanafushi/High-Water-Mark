// End-to-end demo: runs everything from scratch with fresh accounts
//
//   0. move the previous state (.wallets.json and data/ records) to backups/
//   1. accounts        … victims, municipality, donor (national) / mock RLUSD issuer
//   2. past certificate … give victim A a FINAL certificate for a past disaster (CHIKUMA2025) → repeat-victim household
//   3. program accounts … national, prefecture, city, NGO (multisig, master key disabled, funded)
//   4. eligibility     … zone scores (hash anchored on-chain), ID check, photo AI, jury → decide claims A–I
//   5. advance         … provisional certificate → one escrow per donor → A releases / B stays unclaimed
//   6. final payout    … field survey (A fully destroyed, B below floor) → settle per donor
//   7. expiry & return … wait for B's advances to expire; the keeper returns them to each donor
//
//   No API keys needed (photo AI judgements and jury votes are pre-computed).
//   Open the dashboard (npm run dashboard) in another window to watch the changes.
//
//   DEMO_EXPIRY_SEC … advance deadline in seconds; short for the demo (default 90)
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { connect } from "./common.js";
import { isRealRlusd, loadTreasury, tokenBalance, TESTNET_RLUSD_ISSUER } from "./token.js";
import { loadPrograms, amountScale } from "./rules/engine.js";

const EXPIRY = Number(process.env.DEMO_EXPIRY_SEC ?? 90);
const env = { ...process.env, ADVANCE_VALID_SEC: String(EXPIRY), REMAINING_VALID_SEC: "900" };

function banner(title: string) {
  const line = "─".repeat(64);
  console.log(`\n${line}\n ${title}\n${line}`);
}
function run(script: string, extraEnv: Record<string, string> = {}) {
  const r = spawnSync("npx", ["tsx", script], { stdio: "inherit", env: { ...env, ...extraEnv } });
  if (r.status !== 0) {
    console.error(`\n${script} が失敗しました（終了コード ${r.status}）。Testnetが混んでいる可能性があります。少し待ってから再実行してください`);
    process.exit(r.status ?? 1);
  }
}
const sleep = (s: number) => new Promise((res) => setTimeout(res, s * 1000));

// --- With real RLUSD, check the treasury balance first (do not waste RLUSD on a run that cannot finish) ---
if (isRealRlusd()) {
  banner("本物のTestnet RLUSDで実行します");
  const t = loadTreasury();
  if (!t) { console.error("受け皿口座がありません。先に npm run treasury を実行してください"); process.exit(1); }
  const need = loadPrograms().reduce((s, p) => s + p.pool, 0);
  const c = await connect();
  const have = Number(await tokenBalance(c, t.address, TESTNET_RLUSD_ISSUER));
  await c.disconnect();
  console.log(`  受け皿口座 ${t.address}：${have} RLUSD / 必要 ${need} RLUSD（金額は ${amountScale()} 倍に縮小）`);
  if (have < need) { console.error("  RLUSDが足りません。tryrlusd.com で受け皿口座に入れてから再実行してください"); process.exit(1); }
}

// --- 0. Back up ---
banner("0. 前回の状態を退避");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const dir = `backups/${stamp}`;
mkdirSync(dir, { recursive: true });
for (const f of [".wallets.json", "data/escrows.json", "data/eligibility.json", "data/clawback.json"]) {
  if (existsSync(f)) {
    renameSync(f, `${dir}/${f.replace("/", "_")}`);
    console.log(`  ${f} → ${dir}/`);
  }
}

banner(`1. 口座の準備（被災者・自治体・ドナー${isRealRlusd() ? "" : " / 模擬RLUSDの発行者"}）`);
run("src/01_setup.ts");
if (!isRealRlusd()) run("src/04_token_setup.ts"); // no issuer is created for real RLUSD

banner("2. 被災者Aに、過去の災害の罹災証明（繰り返し被災した世帯）");
run("src/08_credential.ts");

banner("3. プログラム口座（国・県・市・海外NGO）");
run("src/10_programs_setup.ts");

banner("4. 受給資格の検証（被害オラクル・IDブリッジ・陪審）");
run("src/09_eligibility.ts");

banner(`5. 先払い（先払いの期限は ${EXPIRY} 秒）`);
const t0 = Date.now();
run("src/11_advance.ts");

banner("6. 本認定と後払い");
run("src/13_final.ts");

banner("7. 失効と返還");
const wait = Math.max(0, EXPIRY + 20 - Math.floor((Date.now() - t0) / 1000));
if (wait > 0) {
  console.log(`  Bの先払いの期限が切れるまで ${wait} 秒待ちます（ダッシュボードで残り時間が見えます）…`);
  await sleep(wait);
}
run("src/12_keeper.ts");

banner("8. 検証（プログラム口座の署名者・マスターキー・ルールのハッシュを台帳から読み直す）");
run("src/verify-programs.ts");

banner("完了");
console.log("  ダッシュボード（npm run dashboard → http://localhost:8080）で、配分・給付・失効・返還をまとめて確認できます");
