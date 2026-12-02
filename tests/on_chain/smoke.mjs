/* Evasive against GenLayer Studio (chain 61999, Studio v0.123, GenVM v0.4), with throwaway accounts. Deploys its own copy.
 *
 *   npm ci                                         # genlayer-js 2.0.0, pinned by package-lock.json
 *   node tests/on_chain/smoke.mjs                  # the whole run, about an hour and a half
 *   RESUME=1 node tests/on_chain/smoke.mjs         # continue a run that was cut off, from the saved state
 *   STATE=/some/dir/run.json ...                   # the state file: keys, contract address, every step made
 *   FRESH=1 ...                                    # start over even though a saved run exists
 *
 * Studio v0.123 charges fees: every deploy and write carries the distribution and fee value quoted by
 * estimateTransactionFees(), and every transaction is checked for both its status (FINALIZED) and its execution
 * result (FINISHED_WITH_RETURN or FINISHED_WITH_ERROR). What a transaction cost its sender is read from the
 * transaction's own fee accounting (paid less refunded), so every wallet can be checked to the atto.
 *
 * Five accounts the script generates and funds itself: RESPONDENT holds the session; ANA, BO and CY ask; STRANGER
 * takes no part and is refused everywhere it tries, except the calls anyone may make (settle, close).
 *
 * Phases:
 *   A  deploy; deposits; RESPONDENT opens S1 (an invented app's release Q&A: cap 8, a 0.1 GEN question fee, a 0.6
 *      GEN stake, so a 0.075 GEN reserve per slot, a 0.05 GEN challenge bond). RESPONDENT tries to ask its own
 *      session and STRANGER pays half the fee: both refused, the value back in the same transaction. ANA, BO and CY
 *      ask six questions; STRANGER repeats question 1 word for word: refused, value back. STRANGER tries to settle
 *      a question early and to answer one: refused. RESPONDENT answers four questions and openly declines one.
 *      BO tries to challenge ANA's question: refused. Three challenges, one consensus round each, every validator
 *      reading the question and the reply in two orders: ANA (a real answer: answered), BO (a refusal posted as an
 *      answer: declined), CY (a reply about excitement with no date: evasive). CY challenges again: refused.
 *   B  the answer deadline passes. RESPONDENT tries to answer question 4 late: refused. STRANGER settles it:
 *      unanswered, the fee and half the reserve to ANA.
 *   C  the challenge window ends. STRANGER settles question 6 (answered, unchallenged) and closes S1; the deployed
 *      code is compared with contracts/evasive.py byte for byte; the scorecard and the views are checked; every
 *      party withdraws; the contract ends holding exactly what stats() says it owes (nothing); every wallet ends
 *      where the money table says, its own bonds, question fees and transaction fees included.
 *
 * Every refusal is a signed transaction. A round the validators do not carry stores nothing; it is sent again and
 * both transactions are kept. Every id is read from the receipt of the call that made it. Every wait is by the
 * chain's own clock, read from the views. Every step is saved as it is made, so a run cut off continues with
 * RESUME=1 without sending anything twice.
 */
import { createClient, createAccount, generatePrivateKey } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const RPC = "https://studio.genlayer.com/api";
const EXPLORER = "https://explorer-studio.genlayer.com";
const STATE = process.env.STATE || join(tmpdir(), "evasive-smoke-state.json");
const RECORD = process.env.RECORD || STATE.replace(/\.json$/, "") + "-record.json";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().slice(11, 19);
const rpc = async (m, p) => {
  let last;
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: m, params: p }) });
      const j = await r.json();
      if (j.error && (j.error.code === -32029 || j.error.code === -32429 || r.status === 429)) { await sleep(((j.error.data?.retry_after_seconds) || 20) * 1000); continue; }
      if (j.error) { last = new Error(m + ": " + JSON.stringify(j.error).slice(0, 200)); await sleep(6000); continue; }
      return j.result;
    } catch (e) { last = e; await sleep(4000); }
  }
  throw last;
};
let pass = 0, fail = 0;
const ok = (n, c, d = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${d ? "  - " + d : ""}`); return !!c; };
const GEN = 10n ** 18n;
const tally = (v) => `${v.agree} agree, ${v.disagree} disagree, ${v.idle} idle`;
const sha = (x) => createHash("sha256").update(x).digest("hex");
const FILE = readFileSync(new URL("../../contracts/evasive.py", import.meta.url));

// ---------- state ----------
if (existsSync(STATE) && !process.env.RESUME && !process.env.FRESH) {
  console.log("A saved run exists. RESUME=1 continues it; FRESH=1 starts over; STATE=<path> keeps another.");
  process.exit(2);
}
const st = existsSync(STATE) && process.env.RESUME && !process.env.FRESH ? JSON.parse(readFileSync(STATE, "utf8")) : {};
st.keys = st.keys || {}; st.steps = st.steps || {}; st.views = st.views || {}; st.order = st.order || []; st.fees = st.fees || {};
const save = () => {
  writeFileSync(STATE, JSON.stringify(st, null, 1));
  const { keys, ...shown } = st;       // the record carries no key
  writeFileSync(RECORD, JSON.stringify(shown, null, 1));
};
const ROLES = ["respondent", "ana", "bo", "cy", "stranger"];
for (const k of ROLES) st.keys[k] = st.keys[k] || generatePrivateKey();
const acct = {}, client = {};
for (const k of ROLES) { acct[k] = createAccount(st.keys[k]); client[k] = createClient({ chain: studionet, account: acct[k] }); }
const rd = createClient({ chain: studionet });
st.accounts = Object.fromEntries(ROLES.map((k) => [k, acct[k].address]));
save();
const A = (k) => st.accounts[k];

const balance = async (a) => BigInt(await rpc("eth_getBalance", [a, "latest"]) || "0x0");
const nonceOf = async (a) => Number(BigInt(await rpc("eth_getTransactionCount", [a, "latest"]) || "0x0"));
const fundOnce = async (k, whole) => {
  st.funded = st.funded || {};
  if (st.funded[k]) return;
  await rpc("sim_fundAccount", { account_address: A(k), amount: whole * 1e18 });
  for (let i = 0; i < 20 && (await balance(A(k))) === 0n; i++) await sleep(3000);
  st.funded[k] = String(await balance(A(k))); save();
};

// ---------- fees: quoted before every transaction, and read back from every transaction ----------
const quote = async (who) => {
  for (let i = 0; ; i++) {
    try {
      const q = await client[who].estimateTransactionFees({ leaderTimeunitsAllocation: 600n, validatorTimeunitsAllocation: 600n });
      if (!q?.policy?.enabled || !q?.distribution || !(q.feeValue > 0n)) throw new Error("no usable fee quote: " + JSON.stringify(q, (k, v) => (typeof v === "bigint" ? String(v) : v)).slice(0, 200));
      return { distribution: q.distribution, feeValue: q.feeValue };
    } catch (e) { if (i >= 8) throw e; await sleep(10000); }
  }
};
const feeOf = async (tx) => {
  for (let i = 0; i < 30; i++) {
    const t = await rpc("eth_getTransactionByHash", [tx]);
    const fa = t?.data?.fee_accounting;
    if (fa && fa.status === "settled" && fa.paid_fee_value !== undefined) return BigInt(fa.paid_fee_value) - BigInt(fa.total_refunded || 0);
    await sleep(4000);
  }
  return null;
};

// ---------- transactions ----------
const errText = (e) => String(e?.details || e?.shortMessage || e?.cause?.message || e?.message || e);
const sendRaw = async (who, what, make) => {
  const addr = A(who);
  for (let i = 0; ; i++) {
    const n0 = await nonceOf(addr);
    try { return await make(); } catch (e) {
      const text = errText(e);
      if (i >= 8) throw e;
      console.log(`      ${what} was not taken (${text.slice(0, 70)}); looking again in 20s`);
      await sleep(20000);
      if ((await nonceOf(addr)) > n0) {
        const list = await rpc("sim_getTransactionsForAddress", [addr]);
        const hit = (list || []).find((t) => String(t.from_address).toLowerCase() === addr.toLowerCase() && Number(t.nonce) === n0);
        if (hit?.hash) return hit.hash;
        throw new Error(what + " landed but its hash could not be read back");
      }
    }
  }
};
const countVotes = (t) => { let a = 0, d = 0, idl = 0; for (const k in (t.consensus_data?.votes || {})) { const v = t.consensus_data.votes[k]; if (v === "agree") a++; else if (v === "disagree") d++; else idl++; } return { agree: a, disagree: d, idle: idl }; };
const wait = async (tx) => {
  let stuck = 0;
  for (let i = 0; i < 900; i++) {
    await sleep(4000);
    const t = await rpc("eth_getTransactionByHash", [tx]);
    if (t?.status === "FINALIZED") {
      const lr = t.consensus_data?.leader_receipt, one = Array.isArray(lr) ? lr[0] : lr;
      let msg = "";
      try { msg = Buffer.from(one.result, "base64").toString("utf8").replace(/[^\x20-\x7e]/g, " ").trim(); } catch (e) {}
      const v = countVotes(t);
      return { tx, msg, status: t.status, exec: t.txExecutionResultName || "", leader: one?.execution_result || "", result: t.result_name || "", votes: v, applied: t.result_name === "MAJORITY_AGREE" || v.agree * 2 > v.agree + v.disagree + v.idle, address: t.data?.contract_address || t.to_address || "" };
    }
    if (t?.status === "UNDETERMINED" && (stuck = stuck + 1) > 150) return { tx, msg: "UNDETERMINED", status: t.status, exec: "", leader: "", result: "", votes: countVotes(t), applied: false, address: "" };
    if (t?.status === "CANCELED") return { tx, msg: "CANCELED", status: t.status, exec: "", leader: "", result: "", votes: { agree: 0, disagree: 0, idle: 0 }, applied: false, address: "" };
    if (i > 0 && i % 75 === 0) console.log(`      [${stamp()}] still ${t?.status || "unknown"} after ${Math.round(i * 4 / 60)} minutes: ${tx}`);
  }
  return { tx, msg: "TIMEOUT", status: "TIMEOUT", exec: "", leader: "", result: "", votes: { agree: 0, disagree: 0, idle: 0 }, applied: false, address: "" };
};
const jsonOf = (msg) => { const b = String(msg).indexOf("{"); if (b === -1) return null; try { return JSON.parse(String(msg).slice(b)); } catch (e) { return null; } };
const settleBalance = async (a, before, want) => { for (let i = 0; i < 60; i++) { const b = await balance(a); if (b - before === want) return b; await sleep(4000); } return await balance(a); };

// One step: a signed transaction with quoted fees, its status, execution result and tally, what it returned, and
// what it cost its sender. opt.value is sent with it; opt.money is the change the sender's wallet should show
// apart from the fee, once every transfer has landed (a refund emitted by the call lands a moment after it).
const call = async (id, who, fn, args = [], opt = {}) => {
  if (!st.steps[id]) { st.steps[id] = { id, who, fn, args: args.map((x) => (Array.isArray(x) ? JSON.stringify(x) : String(x))), value: String(opt.value || 0n), tries: [] }; st.order.push(id); }
  const rec = st.steps[id];
  if (!rec.done) {
    if (rec.before === undefined) { rec.before = String(await balance(A(who))); save(); }
    let r;
    for (;;) {
      if (!rec.pending) {
        const fees = await quote(who);
        rec.pending = await sendRaw(who, fn, () => client[who].writeContract({ address: st.contract, functionName: fn, args, fees, ...(opt.value ? { value: opt.value } : {}) }));
        save();
      }
      r = await wait(rec.pending);
      const fee = await feeOf(r.tx);
      st.fees[who] = String(BigInt(st.fees[who] || "0") + (fee ?? 0n));
      rec.tries.push({ tx: r.tx, status: r.status, exec: r.exec, leader: r.leader, result: r.result, votes: r.votes, applied: r.applied, fee: fee === null ? null : String(fee), msg: r.msg, at: stamp() });
      rec.pending = null; save();
      console.log(`      [${stamp()}] ${who.toUpperCase()} ${fn}(${args.map((x) => String(x).slice(0, 26)).join(", ")})${opt.value ? " +" + Number(opt.value) / 1e18 + " GEN" : ""}  ${r.tx}  ${r.status} ${r.exec}  ${tally(r.votes)}  fee ${fee}`);
      if (r.msg === "TIMEOUT" || rec.tries.length >= 4) break;
      if (!r.applied) { console.log("      the validators did not carry that round (" + tally(r.votes) + "), so nothing was stored; sending it again"); continue; }
      break;
    }
    if (opt.money !== undefined) {
      const spent = rec.tries.reduce((s, t) => s + BigInt(t.fee || "0"), 0n);
      const want = (typeof opt.money === "function" ? opt.money(jsonOf(r.msg)) : opt.money) - spent;
      const before = BigInt(rec.before);
      const now = await settleBalance(A(who), before, want);
      rec.delta = String(now - before); rec.want = String(want);
    }
    rec.done = true; save();
  }
  const last = rec.tries[rec.tries.length - 1];
  return { ...last, j: jsonOf(last.msg), tries: rec.tries, delta: rec.delta, want: rec.want };
};
const fine = (r) => r.status === "FINALIZED" && r.exec === "FINISHED_WITH_RETURN";
const refused = (r, words) => r.status === "FINALIZED" && r.exec === "FINISHED_WITH_ERROR" && r.msg.includes(words);
const moved = (r) => r.delta !== undefined && r.delta === r.want;
const votes = (r) => r.tries.map((t) => tally(t.votes)).join(", then ");

const deploy = async (id, who) => {
  if (!st.steps[id]) { st.steps[id] = { id, who, fn: "deploy evasive.py", args: [], value: "0", tries: [] }; st.order.push(id); }
  const rec = st.steps[id];
  if (!rec.done) {
    for (;;) {
      if (!rec.pending) { const fees = await quote(who); rec.pending = await sendRaw(who, "deploy", () => client[who].deployContract({ code: FILE.toString("utf8"), args: [], fees })); save(); }
      const r = await wait(rec.pending);
      const fee = await feeOf(r.tx);
      st.fees[who] = String(BigInt(st.fees[who] || "0") + (fee ?? 0n));
      rec.tries.push({ tx: r.tx, status: r.status, exec: r.exec, result: r.result, votes: r.votes, applied: r.applied, fee: fee === null ? null : String(fee), msg: r.msg.slice(0, 300), at: stamp() });
      rec.address = r.address; rec.pending = null; save();
      console.log(`      [${stamp()}] ${who.toUpperCase()} deploy evasive.py  ${r.tx}  ${r.status} ${r.exec}  ${tally(r.votes)}  ${r.address}`);
      if (r.applied || r.msg === "TIMEOUT" || rec.tries.length >= 3) break;
    }
    rec.done = true; save();
  }
  return rec;
};

// ---------- reads ----------
let lastRead = 0;
const read = async (fn, args = []) => {
  for (let i = 0; i < 30; i++) {
    const gap = 3500 - (Date.now() - lastRead);
    if (gap > 0) await sleep(gap);
    lastRead = Date.now();
    try { return JSON.parse(String(await rd.readContract({ address: st.contract, functionName: fn, args }))); } catch (e) {
      if (i === 29) return { error: "VIEW ERROR " + fn + ": " + errText(e).slice(0, 100) };
      await sleep(/rate|429|limit/i.test(errText(e)) ? 25000 : 10000);
    }
  }
};
const seen = async (id, fn, args = []) => { if (!st.views[id]) { st.views[id] = { fn, args, at: stamp(), out: await read(fn, args) }; save(); } return st.views[id].out; };
// wait, by the chain's own clock, until one of the session's instants has passed
const untilPast = async (field) => {
  for (;;) {
    const s = await read("session", ["S1"]);
    if (s.error || !(Number(s[field]) > 0)) { console.log(`      [${stamp()}] session(S1) could not be read; reading again in 30 s`); await sleep(30000); continue; }
    const now = Number(s.now > 0 ? s.now : Math.floor(Date.now() / 1000));
    const left = Number(s[field]) - now;
    if (left < -5) return;
    console.log(`      [${stamp()}] waiting ${left + 20} s, by the chain clock, for ${field} of S1 to pass`);
    await sleep((left + 20) * 1000);
  }
};

// ---------- the demonstration: the same texts as tests/test_pure.py ----------
const TITLE = "Tidewell app: questions on the next release";
const QS = {
  1: "Will the next release keep tide tables for more than one harbour offline at the same time?",
  2: "How many paying subscribers does Tidewell have today?",
  3: "On what date will the Android version of Tidewell be released?",
  4: "Does Tidewell send my location to any company other than you?",
  5: "Which company hosts the Tidewell servers?",
  6: "Can I export my saved harbours to a file?",
};
const REPLIES = {
  1: "Yes. The next release keeps tables for up to five harbours offline at once; you pick them under Settings, Offline harbours.",
  2: "We do not share subscriber numbers, so I cannot give you that figure.",
  3: "We are very excited about Android, and the team is working hard to bring the best possible experience to every platform as soon as it is ready.",
  5: "We do not name our hosting suppliers.",
  6: "Yes: Settings, then Export, writes your saved harbours to a CSV file.",
};
const REASONS = {
  1: "I am not sure the reply says whether several harbours can be kept offline at the same time.",
  2: "The reply does not give the number of paying subscribers that I asked for.",
  3: "The reply talks about excitement and hard work but gives no release date at all.",
};
const ASKER = { 1: "ana", 2: "bo", 3: "cy", 4: "ana", 5: "bo", 6: "cy" };
const WANT = { 1: "answered", 2: "declined", 3: "evasive", 4: "unanswered", 5: "declined", 6: "answered" };
const CAP = 8n, FEE = GEN / 10n, STAKE = (6n * GEN) / 10n, BOND = GEN / 20n, R = STAKE / CAP;
const ASK = 2100, ANSWER = 900, CHALLENGE = 1800;
const g = (v) => Number(v) / 1e18;

await fundOnce("respondent", 3); await fundOnce("ana", 3); await fundOnce("bo", 3); await fundOnce("cy", 3); await fundOnce("stranger", 3);
if (!st.start) { st.start = {}; for (const k of ROLES) st.start[k] = String(await balance(A(k))); st.started = new Date().toISOString(); save(); }
console.log(`[${stamp()}] ${ROLES.map((k) => k.toUpperCase().padEnd(10) + " " + A(k)).join("\n           ")}`);

// ================================================================ phase A
console.log(`\n[${stamp()}] ---- phase A: deploy, deposits, the session, the questions, the replies, three challenges`);
const dep = await deploy("deploy", "respondent");
st.contract = dep.address; save();
ok(`RESPONDENT deploys contracts/evasive.py with quoted fees: ${dep.tries.at(-1).status}, ${dep.tries.at(-1).exec}`, dep.tries.at(-1).status === "FINALIZED" && /^FINISHED_WITH_RETURN$/.test(dep.tries.at(-1).exec) && /^0x[0-9a-fA-F]{40}$/.test(st.contract), `${tally(dep.tries.at(-1).votes)}  ${st.contract}`);
const dR = await call("depositRespondent", "respondent", "deposit", [], { value: STAKE, money: -STAKE });
ok("RESPONDENT deposits 0.6 GEN of credit, the stake", fine(dR) && dR.j?.credit === String(STAKE) && moved(dR), `${votes(dR)}  ${dR.msg.slice(0, 100)}`);
for (const k of ["ana", "bo", "cy"]) {
  const d = await call("deposit_" + k, k, "deposit", [], { value: BOND, money: -BOND });
  ok(`${k.toUpperCase()} deposits 0.05 GEN of credit, one challenge bond`, fine(d) && d.j?.credit === String(BOND) && moved(d), `${votes(d)}`);
}
const op = await call("open", "respondent", "open_session", [TITLE, CAP, FEE, STAKE, BOND, ASK, ANSWER, CHALLENGE]);
ok(`RESPONDENT opens S1, "${TITLE}": cap 8, the 0.6 GEN stake from credit, a 0.075 GEN reserve per slot`, fine(op) && op.j?.ok === true && op.j?.session === "S1" && op.j?.reserve === String(R) && op.j?.credit === "0", `${votes(op)}  ${op.msg.slice(0, 140)}`);
const own = await call("askSelf", "respondent", "ask", ["S1", "Is this a question the respondent may ask itself?"], { value: FEE, money: 0n });
ok("RESPONDENT tries to ask its own session: refused, the 0.1 GEN back in the same transaction", fine(own) && own.j?.ok === false && String(own.j?.reason).includes("the respondent of S1 may not ask") && own.j?.returned === String(FEE) && moved(own), `${votes(own)}  ${own.j?.reason}`);
const cheap = await call("askCheap", "stranger", "ask", ["S1", "Can I ask a question for half the fee?"], { value: FEE / 2n, money: 0n });
ok("STRANGER pays half the fee: refused, the 0.05 GEN back", fine(cheap) && cheap.j?.ok === false && String(cheap.j?.reason).includes("the question fee of S1 is") && moved(cheap), `${votes(cheap)}  ${cheap.j?.reason}`);
const qid = {};
for (const k of [1, 2, 3, 4, 5, 6]) {
  const a = await call("ask_" + k, ASKER[k], "ask", ["S1", QS[k]], { value: FEE, money: -FEE });
  qid[k] = a.j?.question;
  ok(`${ASKER[k].toUpperCase()} asks question ${k}, paying 0.1 GEN: "${QS[k].slice(0, 60)}"`, fine(a) && a.j?.ok === true && /^Q\d+$/.test(qid[k] || "") && moved(a), `${votes(a)}  ${a.msg.slice(0, 100)}`);
}
st.qid = qid; save();
const rep = await call("askRepeat", "stranger", "ask", ["S1", QS[1]], { value: FEE, money: 0n });
ok("STRANGER asks question 1 again word for word: refused, the session holds it already, the 0.1 GEN back", fine(rep) && rep.j?.ok === false && String(rep.j?.reason).includes("holds this question already") && moved(rep), `${votes(rep)}  ${rep.j?.reason}`);
const se = await call("settleEarly", "stranger", "settle", [qid[4]]);
ok("STRANGER tries to settle question 4 before the answer deadline: refused", refused(se, "may reply to " + qid[4] + " until"), `${votes(se)}  ${se.msg.slice(0, 110)}`);
const sa = await call("answerStranger", "stranger", "answer", [qid[1], "Yes, of course it does."]);
ok("STRANGER tries to answer question 1: refused, only the respondent replies", refused(sa, "only the respondent of S1"), `${votes(sa)}  ${sa.msg.slice(0, 110)}`);
for (const k of [1, 2, 3, 6]) {
  const r = await call("answer_" + k, "respondent", "answer", [qid[k], REPLIES[k]]);
  ok(`RESPONDENT answers question ${k}: "${REPLIES[k].slice(0, 60)}"`, fine(r) && r.j?.kind === "answer", `${votes(r)}  ${r.msg.slice(0, 100)}`);
}
const dc = await call("decline_5", "respondent", "decline", [qid[5], REPLIES[5]]);
ok("RESPONDENT openly declines question 5: settled at once, BO's 0.1 GEN fee back, the reserve back to RESPONDENT", fine(dc) && dc.j?.outcome === "declined" && dc.j?.to_asker === String(FEE) && dc.j?.to_respondent === String(R), `${votes(dc)}  ${dc.msg.slice(0, 140)}`);
const nc = await call("challengeNotAsker", "bo", "challenge", [qid[1], REASONS[1]]);
ok("BO tries to challenge ANA's question 1: refused, only the asker challenges", refused(nc, "only the asker of " + qid[1] + " may challenge"), `${votes(nc)}  ${nc.msg.slice(0, 110)}`);
const out = { 5: "declined" };
const ch = {};
for (const k of [1, 2, 3]) {
  const c = await call("challenge_" + k, ASKER[k], "challenge", [qid[k], REASONS[k]]);
  ch[k] = c; out[k] = c.j?.outcome;
  ok(`${ASKER[k].toUpperCase()} challenges question ${k}: mark ${c.j?.mark}, ${c.j?.outcome} (want ${WANT[k]})`, fine(c) && c.applied && c.j?.outcome === WANT[k] && c.j?.fp?.length === 16, `${votes(c)}  ${JSON.stringify({ mark: c.j?.mark, fp: c.j?.fp, outcome: c.j?.outcome, to_asker: c.j?.to_asker, to_respondent: c.j?.to_respondent, bond_moved: c.j?.bond_moved })}`);
}
st.out = out; save();
const again = await call("challengeAgain", "cy", "challenge", [qid[3], "Still no release date in that reply, I want it read once more."]);
ok("CY challenges question 3 again: refused, each reply is challenged once, no second roll", refused(again, "was challenged already"), `${votes(again)}  ${again.msg.slice(0, 120)}`);

// ================================================================ phase B
console.log(`\n[${stamp()}] ---- phase B: the answer deadline passes; a late answer; the unanswered question`);
await untilPast("answer_by");
const late = await call("answerLate", "respondent", "answer", [qid[4], "No, we never send your location to anyone."]);
ok("RESPONDENT tries to answer question 4 after the deadline: refused", refused(late, "the answer deadline of S1 passed"), `${votes(late)}  ${late.msg.slice(0, 110)}`);
const s4 = await call("settle_4", "stranger", "settle", [qid[4]]);
out[4] = s4.j?.outcome; st.out = out; save();
ok("STRANGER settles question 4: unanswered, ANA gets the 0.1 GEN fee and half the reserve (0.0375 GEN)", fine(s4) && s4.j?.outcome === "unanswered" && s4.j?.to_asker === String(FEE + R / 2n) && s4.j?.to_respondent === String(R - R / 2n), `${votes(s4)}  ${s4.msg.slice(0, 140)}`);

// ================================================================ phase C
console.log(`\n[${stamp()}] ---- phase C: the challenge window ends, settlement, the code read back, the views, the money`);
await untilPast("challenge_end");
const s6 = await call("settle_6", "stranger", "settle", [qid[6]]);
out[6] = s6.j?.outcome; st.out = out; save();
ok("STRANGER settles question 6, answered and never challenged: the fee and the reserve to RESPONDENT", fine(s6) && s6.j?.outcome === "answered" && s6.j?.to_respondent === String(FEE + R), `${votes(s6)}  ${s6.msg.slice(0, 140)}`);
const cl = await call("close", "stranger", "close", ["S1"]);
const unused = STAKE - 6n * R;
ok(`STRANGER closes S1: the unused stake (${g(unused)} GEN, two slots never asked) back to RESPONDENT`, fine(cl) && cl.j?.returned === String(unused), `${votes(cl)}  ${cl.msg.slice(0, 200)}`);
// the money table, worked out here from the outcomes the run actually produced
const money = { respondent: 0n, ana: 0n, bo: 0n, cy: 0n };
for (const k of [1, 2, 3, 4, 5, 6]) {
  const a = ASKER[k], o = out[k], challenged = [1, 2, 3].includes(k);
  if (o === "answered") { money.respondent += FEE + R; if (challenged) { money.respondent += BOND; money[a] -= BOND; } }
  else if (o === "declined") { money[a] += FEE; money.respondent += R; }
  else if (o === "evasive") { money[a] += FEE + R; }
  else if (o === "unclear") { money.respondent += FEE + R; }
  else if (o === "unanswered") { money[a] += FEE + R / 2n; money.respondent += R - R / 2n; }
}
money.respondent += unused;
{
  const chain = Buffer.from(String(await rpc("gen_getContractCode", [st.contract])), "base64");
  st.code = { address: st.contract, bytes: chain.length, sha256: sha(chain), file_bytes: FILE.length, file_sha256: sha(FILE), identical: Buffer.compare(chain, FILE) === 0 };
  save();
  ok(`the code deployed at ${st.contract} is byte for byte contracts/evasive.py`, st.code.identical, `${chain.length} bytes, sha256 ${st.code.sha256}`);
  const card = await seen("scorecard", "scorecard", ["S1"]);
  const count = (o) => Object.values(out).filter((x) => x === o).length;
  ok(`scorecard(S1) reads asked 6, answered ${count("answered")}, declined ${count("declined")}, evasive ${count("evasive")}, unanswered ${count("unanswered")}, challenged 3, open 0`, card.asked === 6 && card.answered === count("answered") && card.declined === count("declined") && card.evasive === count("evasive") && card.unanswered === count("unanswered") && card.unclear === count("unclear") && card.challenged === 3 && card.open === 0, JSON.stringify(card));
  const q3 = await seen("question3", "question", [qid[3]]);
  ok(`question(${qid[3]}) keeps the question, the reply, CY's reason word for word, the mark and the fingerprint`, q3.text === QS[3] && q3.reply === REPLIES[3] && q3.reason === REASONS[3] && q3.mark === ch[3].j?.mark && q3.fp === ch[3].j?.fp && q3.challenged === true && q3.asker === A("cy").toLowerCase(), JSON.stringify({ mark: q3.mark, fp: q3.fp, outcome: q3.outcome, to_asker: q3.to_asker }));
  const sess = await seen("session", "session", ["S1"]);
  ok("session(S1) reads closed, nothing open, the stake accounted", sess.closed === true && sess.open === 0 && sess.phase === "closed" && sess.returned_at_close === String(unused), JSON.stringify({ to_askers: sess.to_askers, to_respondent: sess.to_respondent, bonds_won: sess.bonds_won, stake_paid: sess.stake_paid }));
  const rules = await seen("rules", "rules", []);
  ok("rules() publishes the question word for word and the comparison", rules.challenge?.question === "Does the REPLY give the asker the information the QUESTION asks for, openly decline to give it, or appear to answer while not giving it? Answer with ANSWERED, DECLINED or EVASIVE." && String(rules.compared).includes("exact equality"), "");
  const owed = { respondent: money.respondent, ana: BOND + money.ana, bo: BOND + money.bo, cy: BOND + money.cy };
  const statsBefore = await read("stats", []);
  const heldBefore = await balance(st.contract);
  ok("before the withdrawals the contract holds exactly the credit it owes, nothing in escrow", heldBefore === BigInt(statsBefore.held) && statsBefore.escrow_total === "0" && BigInt(statsBefore.credit_total) === Object.values(owed).reduce((a, b) => a + b, 0n), `${heldBefore} held, stats ${JSON.stringify({ credit_total: statsBefore.credit_total, escrow_total: statsBefore.escrow_total })}`);
  for (const k of ["respondent", "ana", "bo", "cy"]) {
    const w = await call("withdraw_" + k, k, "withdraw", [], { money: owed[k] });
    ok(`${k.toUpperCase()} withdraws ${g(owed[k])} GEN of credit, and its wallet shows it, less the fee`, fine(w) && w.j?.withdrawn === String(owed[k]) && moved(w), `${votes(w)}  delta ${w.delta}, want ${w.want}`);
  }
  let held = await balance(st.contract);
  for (let i = 0; i < 30 && held !== 0n; i++) { await sleep(4000); held = await balance(st.contract); }
  const stats = await seen("stats", "stats", []);
  ok("the contract ends holding nothing, and stats() agrees: every deposit and fee went out to its owner", held === 0n && stats.held === "0" && stats.challenges === 3 && stats.refused_payments === 3 && stats.returned === String(FEE + FEE / 2n + FEE), `${held} held, ${JSON.stringify({ held: stats.held, deposited: stats.deposited_total, withdrawn: stats.withdrawn_total, returned: stats.returned })}`);
  // the wallets: re-read after the emitted transfers have landed before judging them
  const want = { respondent: -STAKE + owed.respondent, ana: -BOND - 2n * FEE + owed.ana, bo: -BOND - 2n * FEE + owed.bo, cy: -BOND - 2n * FEE + owed.cy, stranger: 0n };
  const net = (k) => BigInt(st.end[k]) - BigInt(st.start[k]);
  const right = () => ROLES.every((k) => net(k) === want[k] - BigInt(st.fees[k] || "0"));
  for (let i = 0; i < 15; i++) {
    st.end = {}; for (const k of ROLES) st.end[k] = String(await balance(A(k)));
    if (right()) break;
    await sleep(8000);
  }
  st.ended = new Date().toISOString(); save();
  ok("every wallet ends where the money table says: its own bonds, question fees and transaction fees included", right(), ROLES.map((k) => `${k.toUpperCase()} ${g(net(k))} (money ${g(want[k])}, tx fees ${g(BigInt(st.fees[k] || "0"))})`).join("  "));
}

st.checks = { pass, fail }; save();
console.log(`\n${pass} passed, ${fail} failed`);
console.log(`Evasive: ${st.contract}  ${EXPLORER}/address/${st.contract}`);
console.log("transactions:", st.order.reduce((n, id) => n + st.steps[id].tries.length, 0), "in", st.order.length, "steps; sent a second time:", st.order.filter((id) => st.steps[id].tries.length > 1).join(", ") || "none");
for (const id of st.order) { const s = st.steps[id]; console.log(`${id.padEnd(18)} ${s.tries.map((t) => t.tx + " " + t.status + " " + t.exec + " " + tally(t.votes)).join(" | ")}`); }
process.exit(fail ? 1 : 0);
