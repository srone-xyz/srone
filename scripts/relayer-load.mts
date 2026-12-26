// The relayer under stress, on a local fork: many requests at once, a gap in the transaction numbers, a stuck transaction, a jump of the gas
// price, a restart in the middle, transactions that fail only on the chain, and one visitor against the daily limit.
//   ANVIL=/path/to/anvil npx tsx --conditions=react-server scripts/relayer-load.mts        (and once more with PART=abuse)
// The relayer runs in a process of its own with the real route handlers, so that it can be killed. No site build is needed.
import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import type { Hex, Order } from "../src/lib/zk/spend";

const PORT_ = 7646;
const HERE = new URL(import.meta.url).pathname.replaceAll("%20", " ");

if (process.argv[2] === "serve") {
  const [relay, group] = await Promise.all([import("../src/app/api/relay/route"), import("../src/app/api/relay/group/route")]);
  http
    .createServer(async (req, res) => {
      const parts: Buffer[] = [];
      for await (const b of req) parts.push(b as Buffer);
      const request = new Request(`http://localhost:${PORT_}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(req.method === "POST" ? { body: Buffer.concat(parts) } : {}) });
      const answer = await (req.url === "/api/relay/group" ? group.POST(request) : req.method === "POST" ? relay.POST(request) : relay.GET(request));
      res.writeHead(answer.status, { "content-type": "application/json" }).end(await answer.text());
    })
    .listen(PORT_, "127.0.0.1");
} else {
  const { ANVIL_KEYS, URL_, deployAll, pub, readVault, startFork, walletOf } = await import("./chain-lib.mjs");
  const { keysFrom, newSeed, innerFor } = await import("../src/lib/zk/keys");
  const { hex32, randomField } = await import("../src/lib/zk/field");
  const { Ledger } = await import("../src/lib/zk/ledger");
  const { nodeProver } = await import("../src/lib/zk/node");
  const { ETH, build, spendOf } = await import("../src/lib/zk/spend");
  const { callData } = await import("../src/lib/sronevault");
  const { VaultLog } = await import("../src/lib/vaultlog");
  type RawLog = import("../src/lib/sronevault").RawLog;

  const TOKEN = (process.argv[2] ?? "0x52ebc3753efd91476102fbb261cc4c9a92de57a1") as Hex;
  const E = 10n ** 18n;
  let bad = 0;
  const check = (what: string, ok: boolean, more = "") => {
    if (!ok) bad++;
    console.log(`${ok ? "PASS" : "FAIL"} ${what}${more ? `  (${more})` : ""}`);
  };
  const eth = (n: bigint) => `${(Number(n) / 1e18).toFixed(7)} ETH`;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const ask = (method: string, params: unknown[] = []) => pub.request({ method, params } as never) as Promise<unknown>;

  const stopFork = await startFork();
  const [owner, relayer, a, stranger] = [0, 1, 2, 3].map(walletOf);
  const R = relayer.account.address.toLowerCase() as Hex;
  const { vault, verifier, block } = await deployAll(owner.account.address.toLowerCase() as Hex, [a.account.address.toLowerCase() as Hex]);
  let child: ChildProcess | null = null;
  let output = "";
  /** tsx starts a second process, so the whole group has to go. */
  const kill = () => {
    if (child?.pid)
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // already gone
      }
    child = null;
  };
  const stop = () => {
    kill();
    stopFork();
  };
  process.on("exit", stop);
  async function serve(cap = "0.02", round = "3600") {
    kill();
    await sleep(300);
    child = spawn("npx", ["tsx", "--conditions=react-server", HERE, "serve"], { detached: true, env: { ...process.env, NEXT_PUBLIC_ROBINHOOD_RPC_URL: URL_, ROBINHOOD_RPC_URL: URL_, NEXT_PUBLIC_SRONE_LOCAL: `${vault},${verifier},${block}`, SRONE_RELAYER_KEY: ANVIL_KEYS[1], SRONE_RELAYER_DAILY_ETH: cap, SRONE_TEST_ROUND: round, TRUST_PROXY_HEADERS: "1", CLIENT_IP_HEADER: "x-visitor" }, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout!.on("data", (b) => (output += b));
    child.stderr!.on("data", (b) => (output += b));
    for (let i = 0; i < 80; i++) {
      if (await status().then(() => true, () => false)) return;
      await sleep(250);
    }
    throw new Error(`the relayer did not start: ${output.slice(-600)}`);
  }
  type Status = { on: boolean; why: string | null; fees: Record<string, string>; rounds: { size: string; fee: string; feeTo: Hex; deadline: string; closes: number; waiting: number }[] };
  const status = () => fetch(`http://127.0.0.1:${PORT_}/api/relay`, { headers: { "x-visitor": "198.51.100.250" } }).then((r) => r.json() as Promise<Status>);
  type Answer = { http: number; hash?: Hex; error?: string; ms: number };
  async function post(path: string, body: unknown, ip: string): Promise<Answer> {
    const t = Date.now();
    try {
      const r = await fetch(`http://127.0.0.1:${PORT_}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-visitor": ip }, body: JSON.stringify(body) });
      return { http: r.status, ...((await r.json()) as object), ms: Date.now() - t };
    } catch {
      return { http: 0, error: "no answer", ms: Date.now() - t };
    }
  }
  const ipOf = (n: number) => `10.${1 + (n >> 8)}.${n & 255}.7`; // every visitor in a network of its own

  /* ---- blocks are made here, so that a base fee can be held and a transaction can be kept waiting ---- */
  let base = 0n;
  let mining = true;
  let left = false;
  await ask("evm_setAutomine", [false]);
  const miner = (async () => {
    while (!left) {
      if (mining) {
        await ask("anvil_setNextBlockBaseFeePerGas", [`0x${base.toString(16)}`]).catch(() => undefined);
        await ask("evm_mine").catch(() => undefined);
      }
      await sleep(250);
    }
  })();
  base = 20_000_000n;
  const P0 = base;

  /* ---- 100 notes of one key ---- */
  const me = new Ledger(keysFrom(newSeed()));
  const PART = process.env.PART === "abuse" ? "abuse" : "load"; // the vault takes 5 ETH, not enough for the notes of both
  const COUNT = PART === "load" ? 84 : 58;
  let n0 = await pub.getTransactionCount({ address: a.account.address });
  const last: Hex[] = [];
  for (let i = 0; i < COUNT; i++) {
    const salt = randomField();
    last.push(await a.sendTransaction({ to: vault, data: callData.deposit(hex32(innerFor(me.keys, "deposit", salt)), hex32(salt)), value: E / 20n, gas: 1_600_000n, nonce: n0++, maxFeePerGas: P0 * 50n, maxPriorityFeePerGas: 0n }));
  }
  await Promise.all(last.map((hash) => pub.waitForTransactionReceipt({ hash })));
  const log = new VaultLog(block);
  await log.read(async (from, to) => (await ask("eth_getLogs", [{ address: vault, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }])) as RawLog[], Number(await pub.getBlockNumber({ cacheTime: 0 })));
  me.add(log.events);
  const notes = [...me.notes.values()];
  check(`setup: ${COUNT} deposits`, notes.length === COUNT && hex32(me.tree.root) === (await readVault<Hex>(vault, "root")));
  const prover = await nodeProver();
  const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 7000);
  const texts = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]));
  const make = async (order: Order, note = notes.pop()!) => {
    const built = build({ where: { chainId: 4663, vault }, keys: me.keys, tree: me.tree, spend: [note], order });
    return { note, spend: spendOf(built, await prover.prove(built)) };
  };
  let person = 0x7000;
  const someone = () => `0x${(++person).toString(16).padStart(40, "0")}` as Hex;
  /** A withdrawal of 0.01 ETH through the relayer. */
  async function out(fee: bigint, note = notes.pop()!) {
    const payment = { asset: ETH, amount: E / 100n, to: someone(), fee, feeTo: R, deadline: deadline() };
    const { spend } = await make({ kind: "withdraw", payment }, note);
    return { payment, spend, note, body: { kind: "withdraw", spend, payment: texts(payment) } };
  }
  /** The same without the relayer, from an ordinary wallet. */
  async function alone(note = notes.pop()!, tip = 0n) {
    const payment = { asset: ETH, amount: E / 100n, to: someone(), fee: 0n, feeTo: ETH, deadline: deadline() };
    const { spend } = await make({ kind: "withdraw", payment }, note);
    return { to: payment.to, send: () => stranger.sendTransaction({ to: vault, data: callData.withdraw(spend, payment), gas: 5_500_000n, maxFeePerGas: P0 * 100n, maxPriorityFeePerGas: tip }) };
  }
  const paid = async (to: Hex) => (await pub.getBalance({ address: to })) > 0n;
  const landed = (hash: Hex) => pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
  const money = () => pub.getBalance({ address: relayer.account.address });
  const fee0 = async () => BigInt((await status()).fees.withdraw);

  await serve();
  const fee = await fee0();
  console.log(`     fee of a withdrawal at ${P0} wei per gas: ${eth(fee)}`);

  if (PART === "load") {
  /* 1 ---- fifty at once ---- */
  {
    const list = [];
    for (let i = 0; i < 50; i++) list.push(await out(fee));
    const before = await money();
    const t = Date.now();
    const answers = await Promise.all(list.map((x, i) => post("/api/relay", x.body, ipOf(i))));
    const all = Date.now() - t;
    const sent = answers.filter((x) => x.http === 200);
    const refused = answers.filter((x) => x.http === 422);
    const receipts = await Promise.all(sent.map((x) => landed(x.hash!)));
    const numbers = (await Promise.all(sent.map((x) => pub.getTransaction({ hash: x.hash! })))).map((x) => x.nonce);
    check("50 at once: every answer is a sent transaction or a clear refusal", sent.length + refused.length === 50 && sent.length > 0, `${sent.length} sent, ${refused.length} refused (${[...new Set(refused.map((x) => x.error))].join(" | ") || "-"}), last answer after ${(all / 1000).toFixed(1)} s`);
    check("50 at once: all that were sent worked, each with its own number", receipts.every((r) => r.status === "success") && new Set(numbers).size === numbers.length);
    check("50 at once: nobody waits longer than a minute", all < 60_000, `${(all / sent.length).toFixed(0)} ms per transaction`);
    check("50 at once: the relayer lost nothing", (await money()) >= before, `${eth((await money()) - before)} more`);
    let again = 0;
    for (const [i, x] of list.entries()) if (answers[i].http !== 200 && again < 3 && (await post("/api/relay", x.body, ipOf(300 + i))).http === 200) again++;
    if (refused.length) check("50 at once: a refused one works a moment later, with the same proof", again === 3);
  }

  /* 2 ---- a gap in the numbers ---- */
  {
    const n = await pub.getTransactionCount({ address: relayer.account.address, blockTag: "pending" });
    const later = await relayer.sendTransaction({ to: R, value: 0n, nonce: n + 2, gas: 21_000n, maxFeePerGas: P0 * 50n, maxPriorityFeePerGas: 0n });
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push(await post("/api/relay", (await out(fee)).body, ipOf(400 + i)));
    const ok = await Promise.all(answers.map((x) => (x.hash ? landed(x.hash).then((r) => r.status === "success") : false)));
    check("a gap: four requests in a row work, and the transaction behind the gap lands", ok.every(Boolean) && (await landed(later)).status === "success", `slowest answer ${Math.max(...answers.map((x) => x.ms))} ms ${answers.map((x) => x.error ?? "").join("")}`);
  }

  /* 3 ---- stuck: the base fee rises above what the transaction may pay ---- */
  {
    const [x, y] = [await out(fee), await out(fee * 6n)];
    const solo = await alone();
    const before = await money();
    mining = false;
    await sleep(400);
    const first = post("/api/relay", x.body, ipOf(500));
    await sleep(1500);
    base = P0 * 5n;
    mining = true;
    const second = post("/api/relay", y.body, ipOf(501));
    const hash = await solo.send();
    check("stuck: a withdrawal without the relayer lands meanwhile", (await landed(hash)).status === "success" && (await paid(solo.to)));
    const [f, s] = await Promise.all([first, second]);
    check("stuck: the first visitor learns what happened", f.http !== 200 || (await pub.getTransactionReceipt({ hash: f.hash! }).then((r) => r.status === "success", () => false)), `${f.error ?? f.hash} after ${(f.ms / 1000).toFixed(1)} s`);
    const landed2 = Boolean(s.hash) && (await pub.getTransactionReceipt({ hash: s.hash! }).then((r) => r.status === "success", () => false));
    check("stuck: the next visitor, who pays the new price, gets through within 45 s", landed2 && s.ms < 45_000, `${s.error ?? ""} after ${(s.ms / 1000).toFixed(1)} s`);
    console.log(`     the relayer's money changed by ${eth((await money()) - before)}`);
    base = P0;
    await sleep(1500);
    const free = await alone(x.note);
    if (f.http !== 200) check("stuck: the first visitor's note is still theirs", (await landed(await free.send())).status === "success");
  }

  /* 4 ---- the price jumps between the quote and the request ---- */
  {
    const x = await out(fee);
    const before = await money();
    base = P0 * 4n;
    await sleep(1200);
    const r = await post("/api/relay", x.body, ipOf(510));
    check("price jump: refused at once, before anything is sent", r.http === 422 && r.ms < 10_000 && (await money()) === before, `${r.error} after ${r.ms} ms`);
    const solo = await alone(x.note);
    check("price jump: the same note leaves without the relayer", (await landed(await solo.send())).status === "success");
    base = P0;
    await sleep(1200);
  }

  /* 5 ---- killed while a transaction waits and three people are in a round ---- */
  {
    const round = (await status()).rounds.find((r) => r.size === (E / 50n).toString())!;
    const group = { size: BigInt(round.size), fee: BigInt(round.fee), feeTo: round.feeTo, deadline: BigInt(round.deadline) };
    const kept = [];
    for (let i = 0; i < 3; i++) {
      const to = someone();
      const j = await make({ kind: "together", to, group });
      kept.push(j.note);
      const r = await post("/api/relay/group", { spend: j.spend, to, size: round.size, deadline: round.deadline }, ipOf(520 + i));
      if (r.http !== 200) check("restart: joining works", false, r.error);
    }
    const [x, y] = [await out(fee), await out(fee)];
    mining = false;
    await sleep(400);
    const lost = post("/api/relay", x.body, ipOf(530));
    await sleep(1500);
    kill();
    const l = await lost;
    // It comes back while the old transaction still waits and cannot land, because gas has become dearer.
    base = P0 * 3n;
    mining = true;
    await serve();
    const t = Date.now();
    const dear = BigInt((await status()).fees.withdraw);
    const z = await out(dear, y.note);
    const r = await post("/api/relay", z.body, ipOf(531));
    const good = Boolean(r.hash) && (await landed(r.hash!).then((q) => q.status === "success", () => false));
    check("restart: the visitor in the middle gets no false answer", l.http === 0);
    check("restart: the new process works, although an old transaction is stuck", good, `${r.error ?? ""} after ${((Date.now() - t) / 1000).toFixed(1)} s`);
    base = P0;
    await sleep(1500);
    check("restart: the round is gone", (await status()).rounds.every((q) => q.waiting === 0));
    const solos = [];
    for (const note of kept) solos.push(await alone(note));
    let left_ = 0;
    for (const s of solos) if ((await landed(await s.send())).status === "success") left_++;
    check("restart: the three who waited leave alone with the same notes", left_ === 3);
    if (!(await pub.getBalance({ address: x.payment.to }))) check("restart: the note of the lost request is still usable", (await landed(await (await alone(x.note)).send())).status === "success");
  }

  /* 6 ---- fine in the simulation, refused on the chain: somebody spends the note first, in the same block ---- */
  {
    await serve();
    const before = await money();
    let accepted = 0;
    let said = "";
    for (let i = 0; i < 7; i++) {
      const x = await out(fee);
      const race = await alone(x.note, 10n ** 9n);
      mining = false;
      await sleep(400);
      const r = post("/api/relay", x.body, "203.0.113.9");
      await sleep(900);
      await race.send();
      mining = true;
      const q = await r;
      if (/chain/.test(q.error ?? "") && !/no more|tomorrow/i.test(q.error ?? "")) accepted++;
      else said = q.error ?? `sent ${q.hash}`;
    }
    const lost = before - (await money());
    check("fails on the chain: one visitor cannot do it all day", accepted <= 5, `${accepted} of 7 reached the chain, then: ${said || "nothing"}`);
    console.log(`     the relayer paid ${eth(lost)} for them, the visitor's own transactions paid themselves`);
    const other = await post("/api/relay", (await out(fee)).body, ipOf(540));
    check("fails on the chain: other visitors are still served", other.http === 200, other.error ?? "");
    // The dear kind: the proof is checked first, then the price has moved.
    const quote = { token: TOKEN, amount: E / 50n, minOut: 1n, fee, feeTo: R, deadline: deadline() };
    const probe = await make({ kind: "buy", trade: quote });
    const sim = await pub.call({ account: R, to: vault, data: callData.buy(probe.spend, quote) });
    const exact = { ...quote, minOut: (BigInt(sim.data!) * 9999n) / 10000n };
    const victim = await make({ kind: "buy", trade: exact }, probe.note);
    const push = { token: TOKEN, amount: E / 20n, minOut: 1n, fee: 0n, feeTo: ETH, deadline: deadline() };
    const mover = await make({ kind: "buy", trade: push });
    const b2 = await money();
    mining = false;
    await sleep(400);
    const r = post("/api/relay", { kind: "buy", spend: victim.spend, trade: texts(exact) }, ipOf(541));
    await sleep(900);
    await stranger.sendTransaction({ to: vault, data: callData.buy(mover.spend, push), gas: 6_000_000n, maxFeePerGas: P0 * 100n, maxPriorityFeePerGas: 10n ** 9n });
    mining = true;
    const q = await r;
    check("fails on the chain: a price that moved is reported as such", q.http === 422, q.error);
    console.log(`     that one cost the relayer ${eth(b2 - (await money()))}`);
    check("fails on the chain: the note was not spent", (await landed(await (await alone(victim.note)).send())).status === "success");
  }

  /* 7 ---- one visitor against the daily limit ---- */
  {
    const cap = 3n * 10n ** 14n; // room for about three transactions
    await serve("0.0003");
    let sent = 0;
    for (let i = 0; i < 6; i++) if ((await post("/api/relay", (await out(fee)).body, "203.0.113.77")).http === 200) sent++;
    const s = await status();
    check("daily limit: transactions that repay their gas do not use it up", sent === 6 && s.on, `${sent} of 6 sent with a limit of ${eth(cap)}, relayer ${s.on ? "on" : `off: ${s.why}`}`);
    const solo = await alone();
    check("daily limit: leaving without the relayer never depends on it", (await landed(await solo.send())).status === "success");
  }
  }

  /* 8 ---- people who make the relayer pay on purpose ---- */
  if (PART === "abuse") {
    /**
     * Sends requests whose notes are spent by somebody else just before they land. Each passes the check before sending and fails on the
     * chain. Returns how many failed there and what that cost the relayer.
     */
    type Bad = { post: () => Promise<Answer>; note: string; race: () => Promise<Hex> };
    const bad = async (ip: string): Promise<Bad> => {
      const x = await out(await fee0());
      const race = await alone(x.note, 10n ** 9n);
      return { post: () => post("/api/relay", x.body, ip), note: x.spend.nullifiers[0].slice(2), race: race.send };
    };
    const attack = async (list: Bad[]) => {
      const before = await money();
      const from = await pub.getTransactionCount({ address: relayer.account.address });
      mining = false;
      await sleep(600);
      const answers: Answer[] = [];
      let open = list.length;
      for (const x of list) void x.post().then((a) => (answers.push(a), open--));
      while (open) {
        const pool = (await ask("txpool_content")) as { pending: Record<string, Record<string, { input: string }>> };
        const mine = Object.entries(pool.pending).find(([k]) => k.toLowerCase() === R)?.[1];
        const input = mine && Object.values(mine)[0]?.input;
        if (input) await list.find((x) => input.includes(x.note))!.race();
        await ask("anvil_setNextBlockBaseFeePerGas", [`0x${base.toString(16)}`]);
        await ask("evm_mine");
        await sleep(150);
      }
      mining = true;
      return { answers, onChain: (await pub.getTransactionCount({ address: relayer.account.address })) - from, cost: before - (await money()) };
    };

    await serve();
    const many = [];
    for (let i = 0; i < 8; i++) many.push(await bad("203.0.113.20"));
    const one = await attack(many);
    check("abuse: eight requests of one visitor at once cannot pass the limit together", one.onChain <= 4, `${one.onChain} failed on the chain, cost ${eth(one.cost)}`);

    /* places in three waiting rounds leave room for one more failure */
    {
      const ip = "198.18.7.7";
      let joined = 0;
      for (const r of (await status()).rounds) {
        const to = someone();
        const j = await make({ kind: "together", to, group: { size: BigInt(r.size), fee: BigInt(r.fee), feeTo: r.feeTo, deadline: BigInt(r.deadline) } });
        if ((await post("/api/relay/group", { spend: j.spend, to, size: r.size, deadline: r.deadline }, ip)).http === 200) joined++;
      }
      let failed = 0;
      for (let i = 0; i < 3; i++) failed += (await attack([await bad(ip)])).onChain;
      check("abuse: three places in waiting rounds leave one visitor one more failure", joined === 3 && failed === 1, `${joined} joined, ${failed} failed on the chain`);
    }

    let [block_, cost, last_] = [0, 0n, ""];
    for (let i = 0; i < 24; i++) {
      const q = await attack([await bad(`192.0.2.${i + 1}`)]);
      block_ += q.onChain;
      cost += q.cost;
      last_ = q.answers[0].error ?? "";
    }
    check("abuse: 24 addresses of one network block stop at 20 failures", block_ <= 20, `${block_} failed on the chain, cost ${eth(cost)}; last answer: ${last_}`);
    check("abuse: a visitor of another network is served meanwhile", (await post("/api/relay", (await out(fee)).body, ipOf(700))).http === 200);

    /* a shared exit in which one place is spent just before it lands */
    await serve("0.02", "80");
    const round = (await status()).rounds.find((r) => r.size === (E / 50n).toString())!;
    const group = { size: BigInt(round.size), fee: BigInt(round.fee), feeTo: round.feeTo, deadline: BigInt(round.deadline) };
    const places = [];
    for (let i = 0; i < 3; i++) {
      const to = someone();
      const j = await make({ kind: "together", to, group });
      const q = await post("/api/relay/group", { spend: j.spend, to, size: round.size, deadline: round.deadline }, ipOf(710 + i));
      if (q.http !== 200) check("abuse: joining works", false, q.error);
      places.push(j);
    }
    const spoil = await alone(places[2].note, 10n ** 9n);
    const [b, from] = [await money(), await pub.getTransactionCount({ address: relayer.account.address })];
    while (Date.now() < round.closes * 1000 - 1500) await sleep(200);
    mining = false;
    for (let i = 0; i < 100 && (await pub.getTransactionCount({ address: relayer.account.address, blockTag: "pending" })) === from; i++) await sleep(150);
    await spoil.send();
    mining = true;
    await sleep(25_000);
    const tries = (await pub.getTransactionCount({ address: relayer.account.address })) - from;
    const said = ((await status()) as Status & { dropped?: { closes: number; why: string }[] }).dropped?.find((d) => d.closes === round.closes)?.why;
    check("abuse: a spoiled shared exit is sent at most twice, then dropped with a reason", tries >= 1 && tries <= 2 && Boolean(said), `${tries} on the chain, cost ${eth(b - (await money()))}: ${said}`);
    let away = 0;
    for (const p of places.slice(0, 2)) if ((await landed(await (await alone(p.note)).send())).status === "success") away++;
    check("abuse: the honest members leave alone with the same notes", away === 2);

    /* the day's limit used up by failures from many networks */
    await serve("0.00019");
    const start = await money();
    let off = 0;
    for (let i = 0; i < 14 && !off; i++) {
      const q = await attack([await bad(ipOf(730 + i))]);
      if (/limit for today/.test(q.answers[0].error ?? "")) off = i + 1;
    }
    const lost = start - (await money());
    check("abuse: the day's limit ends it, and the loss stays below that limit", off > 0 && lost <= 190n * 10n ** 12n, `after ${off - 1} failures and ${eth(lost)}`);
    const solo = await alone();
    check("abuse: with the limit used up, a withdrawal without the relayer still works", (await landed(await solo.send())).status === "success" && (await paid(solo.to)));
  }
  console.log(`     ${notes.length} notes left`);
  left = true;
  await miner;
  await prover.close();
  if (bad) console.log(output.split("\n").filter((l) => /\[srone\]/.test(l)).slice(-12).join("\n"));
  console.log(bad ? `\n${bad} check(s) failed` : "\nall checks passed");
  stop();
  process.exit(bad ? 1 : 0);
}
