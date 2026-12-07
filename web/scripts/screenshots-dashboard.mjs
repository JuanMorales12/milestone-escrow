// Captures the dashboard (all escrows, "Mine", mobile) against local anvil.
// Usage: SHOT_PREFIX=15-dashboard-rpc BASE_URL=http://localhost:3100 node scripts/screenshots-dashboard.mjs
// With the indexer configured (NEXT_PUBLIC_SUPABASE_* at build time) the same script captures the indexed view;
// EXPECT_SOURCE=indexer|rpc asserts which backend the page says it used.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { mockWalletInit } from "./mock-wallet.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOT_DIR ?? resolve(here, "../../docs/screenshots");
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const RPC = process.env.LOCAL_RPC_URL ?? "http://127.0.0.1:8545";
const PREFIX = process.env.SHOT_PREFIX ?? "15-dashboard";
const EXPECT = process.env.EXPECT_SOURCE; // "indexer" | "rpc"
const DETAIL_ID = process.env.DETAIL_ID; // also capture /escrow/<id> as `${DETAIL_SHOT}`
const DETAIL_SHOT = process.env.DETAIL_SHOT ?? "17-escrow-timeline";
mkdirSync(OUT, { recursive: true });

const rpc = async (method, params = []) =>
  (await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;
const [, CLIENT] = await rpc("eth_accounts");

const browser = await chromium.launch();

async function open({ viewport = { width: 1280, height: 820 } } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await context.addInitScript(mockWalletInit, { rpc: RPC, account: CLIENT, chainId: 31337 });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.error("[pageerror]", e.message));
  await page.goto(`${BASE}/dashboard`);
  return { context, page };
}

async function loaded(page) {
  await page.getByTestId("stat-locked").waitFor({ timeout: 30000 });
  await page.getByTestId("dashboard-history").waitFor({ timeout: 30000 });
  const label = (await page.getByTestId("data-source").textContent()) ?? "";
  const source = label.startsWith("Indexed") ? "indexer" : "rpc";
  if (EXPECT && source !== EXPECT) throw new Error(`Expected the dashboard to read from "${EXPECT}" but it says: ${label}`);
  console.log(`dashboard source: ${source}`);
}

async function shot(page, name) {
  await page.waitForTimeout(500);
  await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true });
  console.log("captured", name);
}

{
  const { context, page } = await open();
  await loaded(page);
  await shot(page, `${PREFIX}-all`);

  await page.getByRole("button", { name: "Connect wallet" }).first().click();
  await page.getByRole("menuitem", { name: "Browser wallet" }).click();
  await page.getByRole("button", { name: "Disconnect wallet" }).waitFor();
  await page.getByRole("tab", { name: "Mine" }).click();
  await page.getByTestId("dashboard-escrows").waitFor();
  await shot(page, `${PREFIX}-mine`);
  await context.close();
}
if (DETAIL_ID) {
  const { context, page } = await open();
  await page.goto(`${BASE}/escrow/${DETAIL_ID}`);
  await page.getByText("Activity").first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
  await shot(page, DETAIL_SHOT);
  await context.close();
}
{
  const { context, page } = await open({ viewport: { width: 390, height: 844 } });
  await loaded(page);
  await shot(page, `${PREFIX}-mobile`);
  await context.close();
}

await browser.close();
