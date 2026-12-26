// The whole site against a local fork, in a real browser: key, proven backup, deposit, buy, sell, shared exit, leaving without the relayer,
// and getting everything back from the key file alone. Needs Foundry's anvil, Google Chrome and playwright.
//   ANVIL=/path/to/anvil PLAYWRIGHT=/path/to/node_modules/playwright npx tsx --conditions=react-server scripts/e2e-browser.mts <token>
// Builds the site into .next-e2e. The relayer runs with a public test key of anvil, given to that one process.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { erc20Abi, type Hex } from "viem";
import { ANVIL_KEYS, URL_, deployAll, pub, startFork, walletOf } from "./chain-lib.mjs";

const token = (process.argv[2] ?? "0x52ebc3753efd91476102fbb261cc4c9a92de57a1") as Hex;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const SITE_PORT = 7645;
const SITE = `http://localhost:${SITE_PORT}`;
const PASSWORD = "correct horse 42 battery";
const dir = mkdtempSync(join(tmpdir(), "srone-e2e-"));
let fails = 0;
let passes = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) passes++;
  else fails++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};
const eth = (n: bigint) => Number(n) / 1e18;
const fresh = () => privateKeyToAccount(generatePrivateKey()).address;

const stopFork = await startFork();
const user = walletOf(2);
const relayer = walletOf(1);
const d = await deployAll(walletOf(0).account.address.toLowerCase() as Hex, [user.account.address.toLowerCase() as Hex]);
const env = { ...process.env, NEXT_DIST_DIR: ".next-e2e", NEXT_PUBLIC_ROBINHOOD_RPC_URL: URL_, ROBINHOOD_RPC_URL: URL_, NEXT_PUBLIC_SRONE_LOCAL: `${d.vault},${d.verifier},${d.block}` };
if (!process.env.SKIP_BUILD) execFileSync("npx", ["next", "build", "--webpack"], { env, stdio: "ignore" });
const site = spawn("npx", ["next", "start", "-p", String(SITE_PORT)], { env: { ...env, SRONE_RELAYER_KEY: ANVIL_KEYS[1], SRONE_RELAYER_DAILY_ETH: "1", SRONE_TEST_ROUND: "240" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
let output = "";
site.stdout.on("data", (b) => (output += b));
site.stderr.on("data", (b) => (output += b));
const browser = await chromium.launch({ channel: "chrome" });
const stop = async () => {
  await browser.close().catch(() => undefined);
  try {
    process.kill(-site.pid!);
  } catch {
    // already gone
  }
  stopFork();
  rmSync(dir, { recursive: true, force: true });
};
for (let i = 0; i < 40; i++) {
  if (await fetch(SITE).then((r) => r.ok).catch(() => false)) break;
  await new Promise((r) => setTimeout(r, 500));
}

const asked: string[] = [];
let decline = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- playwright is not a dependency of this project
type Page = any;
/** What the script policy of the site refused. */
const blocked: string[] = [];
/** A browser window with two wallets that announce themselves. MetaMask starts on another chain and does not know this one. */
async function window_(withWallet = true): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e: Error) => check("no error in the page", false, e.message.slice(0, 200)));
  page.on("console", (m: { text(): string }) => {
    if (/content security policy/i.test(m.text())) blocked.push(m.text().slice(0, 200));
  });
  if (!withWallet) return page;
  await page.exposeFunction("__wallet", async (method: string, params: { to?: Hex; data: Hex; value?: Hex; gas?: Hex }[]) => {
    asked.push(method);
    if (method !== "eth_sendTransaction") return null;
    if (decline) return { declined: true };
    const t = params[0];
    return user.sendTransaction({ ...(t.to ? { to: t.to } : {}), data: t.data, value: BigInt(t.value ?? 0), gas: BigInt(t.gas ?? 0) || undefined } as never);
  });
  await page.addInitScript("globalThis.__name = (f) => f;"); // tsx wraps functions in this helper
  await page.addInitScript((address: string) => {
    let chain = "0x1";
    let known = false;
    let shared = false;
    const w = window as never as { __wallet: (m: string, p: unknown) => Promise<unknown> };
    const on: Record<string, ((x: unknown) => void)[]> = {};
    const metamask = {
      on: (e: string, f: (x: unknown) => void) => void (on[e] ??= []).push(f),
      removeListener: (e: string, f: (x: unknown) => void) => void (on[e] = (on[e] ?? []).filter((x) => x !== f)),
      request: async ({ method, params }: { method: string; params?: { chainId?: string }[] }) => {
        if (method === "eth_chainId") return chain;
        if (method === "eth_requestAccounts") return (shared = true), [address];
        if (method === "eth_accounts") return shared || sessionStorage.getItem("shared") ? [address] : [];
        await w.__wallet(method === "eth_sendTransaction" ? "ask" : method, params);
        if (method === "wallet_switchEthereumChain" && !known) throw Object.assign(new Error("Unknown chain"), { code: 4902 });
        if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") {
          known = true;
          chain = params![0].chainId!;
          (on.chainChanged ?? []).forEach((f) => f(chain));
          return null;
        }
        if (method === "eth_sendTransaction") {
          const r = await w.__wallet(method, params);
          if ((r as { declined?: boolean })?.declined) throw Object.assign(new Error("User rejected"), { code: 4001 });
          return r;
        }
        return null;
      },
    };
    const phantom = { request: async () => { throw new Error("no"); }, on() {}, removeListener() {} };
    const icon = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>";
    const say = () => {
      for (const [name, rdns, provider] of [["MetaMask", "io.metamask", metamask], ["Phantom", "app.phantom", phantom]] as const)
        window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: rdns, name, icon, rdns }, provider }) }));
    };
    window.addEventListener("eip6963:requestProvider", say);
    say();
  }, user.account.address);
  return page;
}
const go = async (p: Page, href: string) => {
  await p.locator(`a[href="${href}"]:visible`).first().click();
  await p.waitForURL(`**${href}`);
};
const balance = async (p: Page) => parseFloat((await p.getByTestId("balance-eth").innerText()).replace(/,/g, ""));
const synced = (p: Page) => p.getByText("Complete: compared with the contract.").waitFor({ timeout: 40_000 });
const until = async (f: () => Promise<boolean>, ms = 40_000, every = 400) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await f().catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, every));
  }
  return false;
};

try {
  const p = await window_();
  /* ---- wallet ---- */
  await p.goto(`${SITE}/account`);
  await p.locator(".sv-top").getByRole("button", { name: "Connect wallet" }).click();
  const dialog = p.getByRole("dialog");
  await dialog.waitFor();
  check("the dialog shows both wallets", (await dialog.getByText("MetaMask").count()) > 0 && (await dialog.getByText("Phantom").count()) > 0);
  check("Phantom cannot be chosen", await dialog.getByRole("button", { name: /Phantom/ }).first().isDisabled());
  check("no WalletConnect", (await dialog.getByText(/walletconnect/i).count()) === 0);
  await dialog.getByRole("button", { name: /MetaMask/ }).first().click();
  await until(async () => asked.includes("wallet_addEthereumChain"));
  check("connecting adds the chain", asked.includes("wallet_addEthereumChain"));
  const short = user.account.address.slice(-4).toLowerCase();
  check("the header shows the wallet", await until(async () => (await p.locator(".sv-top").innerText()).toLowerCase().includes(short)));
  if (await dialog.isVisible()) await p.keyboard.press("Escape");

  /* ---- key ---- */
  await p.fill("#new-password", "short");
  await p.fill("#new-password-2", "short");
  await p.getByRole("button", { name: "Make my key" }).click();
  check("a weak password makes no key", (await p.getByTestId("check-key").count()) === 0);
  await p.fill("#new-password", PASSWORD);
  await p.fill("#new-password-2", PASSWORD);
  await p.getByRole("button", { name: "Make my key" }).click();
  const [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Download key file" }).click()]);
  const file = join(dir, "key.json");
  await dl.saveAs(file);
  check("no deposit before the file was opened", (await p.getByTestId("deposit").count()) === 0);
  const other = join(dir, "other.json");
  const j = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(other, JSON.stringify({ ...j, data: `0x${"00".repeat((j.data.length - 2) / 2)}` }));
  const finish = p.getByRole("button", { name: "Open it and finish" });
  await p.setInputFiles('input[type="file"]', other);
  await p.fill("#check-password", PASSWORD);
  await finish.click();
  check("another file does not count as the backup", await p.getByText("This is another key file").isVisible());
  await p.setInputFiles('input[type="file"]', file);
  await p.fill("#check-password", "wrong horse 42 battery");
  await finish.click();
  check("a wrong password does not count", await until(async () => p.getByText("This password does not open the file.").isVisible()));
  await p.fill("#check-password", PASSWORD);
  await finish.click();
  await synced(p);
  check("the right file and password open the account", (await balance(p)) === 0);
  check("the stored key is locked", !(await p.evaluate(() => JSON.stringify(localStorage))).includes("seed"));

  /* ---- deposit ---- */
  const deposit = async (size: string) => {
    const before = await balance(p);
    await p.getByTestId("deposit").getByRole("radio", { name: new RegExp(`^${size.replace(".", "\\.")}`) }).click();
    await p.getByTestId("deposit-go").click();
    return until(async () => Math.abs((await balance(p)) - before - Number(size)) < 1e-9, 60_000);
  };
  check("no deposit without the box ticked", await p.getByTestId("deposit-go").isDisabled());
  await p.getByTestId("deposit").getByRole("checkbox").check();
  decline = true;
  await p.getByTestId("deposit-go").click();
  check("declining in the wallet is said and changes nothing", await until(async () => p.getByText("The request was declined in the wallet.").isVisible()));
  decline = false;
  check("deposit 0.05", await deposit("0.05"));
  check("three deposits of 0.02", (await deposit("0.02")) && (await deposit("0.02")) && (await deposit("0.02")), `${await balance(p)} ETH`);
  check("the vault holds 0.11 ETH", (await pub.getBalance({ address: d.vault })) === 11n * 10n ** 16n);

  /* ---- buy and sell ---- */
  await go(p, "/terminal");
  await p.fill("#search", token);
  const ticket = p.getByTestId("ticket");
  await ticket.getByRole("button", { name: "Vault", exact: true }).click();
  await p.fill("#ticket-amount", "0.05");
  const goBuy = p.getByTestId("ticket-go");
  check("the ticket is ready", await until(async () => goBuy.isEnabled(), 60_000), (await ticket.innerText()).replace(/\s+/g, " ").slice(0, 200));
  const nonce = await pub.getTransactionCount({ address: user.account.address });
  const program = /\/zk\/bb.*\.wasm\.gz/;
  await p.route(program, async (route: { fetch(): Promise<{ body(): Promise<Buffer> }>; fulfill(o: { body: Buffer }): Promise<void> }) => {
    const body = await (await route.fetch()).body();
    body[body.length >> 1] ^= 1;
    await route.fulfill({ body });
  });
  await goBuy.click();
  check("a changed prover program is refused before it runs", await until(async () => p.getByText(/not the one this page expects/).first().isVisible(), 60_000));
  await p.unroute(program);
  await until(async () => goBuy.isEnabled(), 30_000);
  await goBuy.click();
  const done = p.getByText(/Done\. The vault traded for you/);
  await done.waitFor({ timeout: 180_000 });
  console.log(`     ${(await done.innerText()).replace(/\s+/g, " ")}`);
  const held = await pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [d.vault] });
  check("buy: the vault holds the token", held > 0n, `${eth(held)}`);
  check("buy: the visitor's wallet sent nothing", (await pub.getTransactionCount({ address: user.account.address })) === nonce);
  await p.screenshot({ path: process.env.SHOT_DIR ? join(process.env.SHOT_DIR, "e2e-terminal.png") : join(dir, "a.png") });
  await ticket.getByRole("button", { name: "Sell", exact: true }).click();
  await ticket.getByRole("button", { name: "50%" }).click();
  await until(async () => goBuy.isEnabled(), 60_000);
  await goBuy.click();
  await done.waitFor({ timeout: 180_000 });
  const left = await pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [d.vault] });
  check("sell: half of the tokens left the vault", left > (held * 49n) / 100n && left < (held * 51n) / 100n);

  /* ---- shared exit ---- */
  await go(p, "/withdraw");
  await p.getByRole("button", { name: "With others" }).click();
  await p.getByRole("radio", { name: /^0\.02/ }).click();
  const people = [fresh(), fresh(), fresh()];
  const block = await pub.getBlockNumber();
  // Late in a round the site already offers the next one, which would split the three.
  await until(async () => {
    const r = (await fetch(`${SITE}/api/relay`).then((x) => x.json())) as { rounds: { closes: number }[] };
    return r.rounds[0].closes - Date.now() / 1000 > 150;
  }, 250_000, 6_000); // slowly: asked too often, the site refuses, and the page in the same browser would keep an old round
  await p.waitForTimeout(16_000);
  for (const [i, to] of people.entries()) {
    await p.fill("#t-to", to);
    await until(async () => p.getByTestId("join-go").isEnabled(), 30_000);
    await p.getByTestId("join-go").click();
    const taken = await until(async () => ((await p.getByTestId("waiting").innerText()).match(/0\.02 ETH to/g) ?? []).length === i + 1, 60_000);
    check(`place ${i + 1} taken`, taken, taken ? "" : (await p.getByTestId("withdraw-together").innerText()).replace(/\s+/g, " ").slice(-420));
  }
  const inRound = (await fetch(`${SITE}/api/relay`).then((x) => x.json())) as { rounds: { size: string; waiting: number }[] };
  check("all three wait in the same round", inRound.rounds.some((r) => r.waiting === 3), inRound.rounds.map((r) => r.waiting).join(" "));
  check("nothing is sent before the round closes", (await pub.getBalance({ address: people[0] })) === 0n);
  check("the three were paid", await until(async () => (await Promise.all(people.map((a) => pub.getBalance({ address: a })))).every((b) => b > 0n), 300_000));
  const paid = await Promise.all(people.map((a) => pub.getBalance({ address: a })));
  check("all three got the same", new Set(paid).size === 1, `${eth(paid[0])} ETH`);
  let txs = 0;
  for (let b = block + 1n; b <= (await pub.getBlockNumber()); b++) txs += (await pub.getBlock({ blockNumber: b })).transactions.length;
  check("in one transaction", txs === 1, `${txs}`);

  /* ---- the relayer's answer is lost: sent all the same, and never sent ---- */
  await p.getByRole("button", { name: "Alone, now" }).click();
  // The box can only be used once the page knows that the relayer is on.
  await until(async () => !(await p.getByTestId("own-wallet").isDisabled()));
  if (await p.getByTestId("own-wallet").isChecked()) await p.getByTestId("own-wallet").uncheck();
  const canHave = async () => parseFloat((await p.getByTestId("withdraw-alone").innerText()).match(/You have ([\d.,]+) ETH/)?.[1] ?? "0");
  for (const really of [true, false]) {
    await p.route("**/api/relay", async (route: { request(): { method(): string }; fetch(): Promise<unknown>; abort(): Promise<void>; fallback(): Promise<void> }) => {
      if (route.request().method() !== "POST") return route.fallback();
      if (really) await route.fetch();
      return route.abort();
    });
    const to = fresh();
    const had = await canHave();
    await p.fill("#w-amount", "0.002");
    await p.fill("#w-to", to);
    await until(async () => p.getByTestId("withdraw-go").isEnabled());
    await p.getByTestId("withdraw-go").click();
    const box = p.getByTestId("held");
    const seen = await until(async () => box.isVisible(), 90_000, 100);
    const words = seen ? (await p.locator("body").innerText()).replace(/\s+/g, " ") : "";
    check(`answer lost, ${really ? "sent" : "not sent"}: the page does not say that nothing moved`, seen && /No answer arrived\. It may have been sent/.test(words) && !/nothing (moved|was sent)/i.test(words));
    if (really) {
      check("answer lost, sent: the new note takes the place of the old one by itself", (await until(async () => !(await box.isVisible()), 40_000)) && (await pub.getBalance({ address: to })) > 0n && Math.abs(had - (await canHave()) - 0.002) < 2e-6, `${had} to ${await canHave()} ETH`);
    } else {
      await p.waitForTimeout(14_000);
      const aside = await canHave();
      check("answer lost, not sent: the old note stays aside", (await box.isVisible()) && aside < had && (await pub.getBalance({ address: to })) === 0n, `${had} to ${aside} ETH`);
      await box.getByRole("button").click();
      check("answer lost, not sent: the note can be freed", (await until(async () => (await canHave()) === had, 5_000)) && !(await box.isVisible()));
    }
    await p.unroute("**/api/relay");
  }

  /* ---- alone, with the relayer and the event copy of this site cut off ---- */
  await p.route("**/api/relay**", (r: { abort: () => Promise<void> }) => r.abort());
  await p.route("**/api/events**", (r: { abort: () => Promise<void> }) => r.abort());
  await p.getByRole("button", { name: "Alone, now" }).click();
  await p.waitForTimeout(16_000);
  await until(async () => !(await p.getByTestId("own-wallet").isDisabled()) || (await p.getByTestId("own-wallet").isChecked()));
  if (!(await p.getByTestId("own-wallet").isChecked())) await p.getByTestId("own-wallet").check();
  const alone = fresh();
  const beforeAlone = parseFloat((await p.getByTestId("withdraw-alone").innerText()).match(/You have ([\d.,]+) ETH/)?.[1] ?? "0");
  await p.fill("#w-amount", "0.01");
  await p.fill("#w-to", alone);
  await until(async () => p.getByTestId("withdraw-go").isEnabled());
  await p.getByTestId("withdraw-go").click();
  check("0.01 ETH leaves without the relayer", await until(async () => (await pub.getBalance({ address: alone })) === 10n ** 16n, 120_000));

  await p.getByText("Paid out.").waitFor({ timeout: 60_000 });
  // From here the page knows of the withdrawal, so what it shows as complete has to be right, with the site's own copy still cut off.
  await go(p, "/account");
  await synced(p);
  const mine = await balance(p);
  check("the page that paid out shows the smaller balance at once", Math.abs(beforeAlone - mine - 0.01) < 2e-6, `${beforeAlone} to ${mine} ETH`);

  /* ---- only the file ---- */
  const q = await window_(false);
  await q.goto(`${SITE}/account`);
  await q.getByRole("button", { name: "I have a key file" }).click();
  await q.setInputFiles('input[type="file"]', file);
  await q.fill("#open-password", PASSWORD);
  await q.getByRole("button", { name: "Open", exact: true }).click();
  await synced(q);
  check("another browser finds the same balance from the file", (await balance(q)) === mine, `${mine} ETH`);
  const last = fresh();
  const r = spawnSync("npx", ["tsx", "--conditions=react-server", "scripts/recover.mts", file, "ETH", "all", last], { env: { ...process.env, VERIFY_RPC_URL: URL_, SRONE_VAULT: `${d.vault},${d.block}`, SRONE_KEY_PASSWORD: PASSWORD }, encoding: "utf8" });
  const data = r.stdout.match(/data\s+(0x[0-9a-f]+)/)?.[1] as Hex | undefined;
  if (data) await walletOf(4).sendTransaction({ to: d.vault, data }).then((hash) => pub.waitForTransactionReceipt({ hash }));
  const got = await pub.getBalance({ address: last });
  check("scripts/recover.mts takes out the rest without any site", got > 0n && Math.abs(eth(got) - mine) < 1e-5, `${eth(got)} ETH ${data ? "" : r.stderr.slice(-300)}`);
  check("the relayer earned at least its gas", (await pub.getBalance({ address: relayer.account.address })) >= 10_000n * 10n ** 18n, `${eth((await pub.getBalance({ address: relayer.account.address })) - 10_000n * 10n ** 18n)} ETH`);
  check("the script policy refused nothing", blocked.length === 0, blocked[0]);
  check("the key never appears in the server's output", !output.includes(ANVIL_KEYS[1].slice(2)) && !output.includes(PASSWORD));
} catch (e) {
  check("the run came to its end", false, String(e).slice(0, 600));
  const open = browser.contexts()[0]?.pages()[0];
  if (open) await open.screenshot({ path: join(process.env.SHOT_DIR ?? tmpdir(), "srone-e2e-fail.png"), fullPage: true }).catch(() => undefined);
  console.log(output.slice(-1500));
}
if (fails || process.env.SHOW_LOG) console.log(output.split("\n").filter((l) => /\[srone\]/.test(l)).slice(-40).join("\n"));
await stop();
console.log(fails ? `\n${fails} of ${fails + passes} check(s) failed` : `\nall ${passes} checks passed`);
process.exit(fails ? 1 : 0);
