// Read each program account back from Testnet and check it is in the promised state
//   npm run verify-programs        (for a real-RLUSD run: npm run verify-programs:real)
//   1. SignerList: quorum 2, members are only that donor's signer and the municipality
//   2. master key disabled (nobody can act alone)
//   3. rules hash recorded in a Memo when the account went live = hash computed from the current data/programs.json
import { convertHexToString } from "xrpl";
import { connect, loadWallet, hasWallet } from "./common.js";
import { loadPrograms, ruleHash, RULES_MEMO_TYPE } from "./rules/engine.js";

const LSF_DISABLE_MASTER = 0x00100000;
const client = await connect();
const municipal = loadWallet("municipal").address;
let bad = 0;
const mark = (ok: boolean) => { if (!ok) bad++; return ok ? "OK" : "NG"; };

for (const p of loadPrograms()) {
  const name = `program_${p.key}`;
  if (!hasWallet(name)) { console.log(`NG  ${name} がありません（先に npm run programs-setup）`); bad++; continue; }
  const addr = loadWallet(name).address;
  const donor = loadWallet(p.signer).address;
  console.log(`\n${p.name}  ${addr}`);

  // 1. SignerList
  const objs: any = await client.request({ command: "account_objects", account: addr, type: "signer_list" } as any);
  const sl = objs.result.account_objects[0];
  const members = (sl?.SignerEntries ?? []).map((e: any) => e.SignerEntry.Account).sort();
  const slOk = sl?.SignerQuorum === 2 && members.length === 2 && members.includes(donor) && members.includes(municipal);
  console.log(`  ${mark(slOk)}  署名者リスト quorum=${sl?.SignerQuorum ?? "-"}  [${members.join(", ")}]`);

  // 2. Master key
  const info: any = await client.request({ command: "account_info", account: addr });
  const disabled = (info.result.account_data.Flags & LSF_DISABLE_MASTER) !== 0;
  console.log(`  ${mark(disabled)}  マスターキー無効`);

  // 3. Rules hash (look for the Memo in the account's transaction history)
  const expected = ruleHash(p);
  const txs: any = await client.request({ command: "account_tx", account: addr, forward: true, limit: 50 } as any);
  let anchored: { hash: string; sha256: string } | null = null;
  for (const t of txs.result.transactions) {
    const tx = t.tx_json ?? t.tx;
    if (tx?.Account !== addr) continue;
    for (const m of tx?.Memos ?? []) {
      if (m.Memo?.MemoType && convertHexToString(m.Memo.MemoType) === RULES_MEMO_TYPE) {
        anchored = { hash: t.hash ?? tx.hash, sha256: JSON.parse(convertHexToString(m.Memo.MemoData)).sha256 };
      }
    }
  }
  if (!anchored) {
    console.log(`  NG  ルールのハッシュの記録が見つかりません（この機能を入れる前に作った口座の可能性）`); bad++;
  } else {
    console.log(`  ${mark(anchored.sha256 === expected)}  ルールのハッシュ  記録 ${anchored.sha256.slice(0, 16)}… / 今のルール ${expected.slice(0, 16)}…`);
    console.log(`      https://testnet.xrpl.org/transactions/${anchored.hash}`);
  }
}

await client.disconnect();
console.log(bad === 0 ? "\nすべてのプログラム口座が約束どおりの状態です" : `\n${bad} 件に問題があります`);
process.exit(bad === 0 ? 0 : 1);
