// Captures README screenshots by driving the real UI in headless Chromium against local anvil.
// Prereqs (handled by scripts/screenshots.sh): anvil on :8545 with seeded demo data, app served on BASE_URL.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { mockWalletInit } from "./mock-wallet.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOT_DIR ?? resolve(here, "../../docs/screenshots");
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const BASE_NOT_DEPLOYED = process.env.BASE_URL_NOT_DEPLOYED; // optional second server
const RPC = process.env.LOCAL_RPC_URL ?? "http://127.0.0.1:8545";
mkdirSync(OUT, { recursive: true });

const rpc = async (method, params = []) =>
  (await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;
const accounts = await rpc("eth_accounts");
const [, CLIENT, FREELANCER, ARBITER] = accounts;
const BROKE = accounts[9]; // never funded with USDC

const browser = await chromium.launch();
const shots = [];

async function session(account, { chainId = 31337, viewport = { width: 1280, height: 820 }, base = BASE } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await context.addInitScript(mockWalletInit, { rpc: RPC, account, chainId });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.error("[pageerror]", e.message));
  await page.goto(base);
  return { context, page };
}

async function connect(page) {
  await page.getByRole("button", { name: "Connect wallet" }).first().click();
  await page.getByRole("menuitem", { name: "Browser wallet" }).click();
  await page.getByRole("button", { name: "Disconnect wallet" }).waitFor();
}

async function shot(page, name, opts = {}) {
  await page.waitForTimeout(opts.settle ?? 400);
  const path = resolve(OUT, `${name}.png`);
  await page.screenshot({ path, fullPage: opts.fullPage ?? false });
  shots.push(path);
  console.log("captured", name);
}

// 1. Client: list, detail, approve (with in-flight tx panel)
{
  const { context, page } = await session(CLIENT);
  await connect(page);
  await page.getByTestId("escrow-list").waitFor();
  await shot(page, "01-my-escrows");

  await page.getByRole("link", { name: /Escrow #1/ }).click();
  await page.getByTestId("milestone-1").waitFor();
  await shot(page, "02-escrow-detail-client", { fullPage: true });

  // Approve milestone 2 (two-click confirm), capture the pending state, then the confirmed state.
  await page.evaluate(() => (window.__mockWallet.slowSignMs = 1500));
  await page.getByTestId("milestone-1").getByRole("button", { name: "Approve and release" }).click();
  await page.getByTestId("milestone-1").getByRole("button", { name: /Release/ }).click();
  await page.getByText("Confirm in wallet").first().waitFor();
  await shot(page, "03-tx-signing", { settle: 150 });
  await page.locator("[data-phase=confirmed]").waitFor({ timeout: 20000 });
  await page.waitForSelector('[data-testid="milestone-1"][data-status="Approved"]', { timeout: 20000 });
  await shot(page, "04-tx-confirmed", { settle: 600 });
  await context.close();
}

// 2. Client: create flow (validation, then the two-step stepper)
{
  const { context, page } = await session(CLIENT);
  await connect(page);
  await page.goto(`${BASE}/create`);
  await page.getByLabel("Freelancer address").fill(FREELANCER);
  await page.getByLabel("Arbiter address").fill(FREELANCER); // invalid on purpose: arbiter == freelancer
  await page.getByLabel("Milestone 1 amount in USDC").fill("1,200");
  await page.getByLabel("Milestone 2 amount in USDC").fill("800.50");
  await page.getByRole("button", { name: "Add milestone" }).click();
  await page.getByLabel("Milestone 3 amount in USDC").fill("12.3456789");
  await page.getByRole("button", { name: /Approve .* USDC|Create escrow/ }).click(); // reveals inline validation
  await shot(page, "05-create-validation", { fullPage: true });

  await page.getByLabel("Arbiter address").fill(ARBITER);
  await page.getByLabel("Milestone 3 amount in USDC").fill("1000");
  await page.getByRole("button", { name: /^Approve 3,000.50 USDC$/ }).click();
  await page.getByRole("button", { name: "Create escrow" }).waitFor({ timeout: 20000 });
  await shot(page, "06-create-approved-step2", { fullPage: true });
  await page.getByRole("button", { name: "Create escrow" }).click();
  await page.waitForURL(/\/escrow\/\d+$/, { timeout: 20000 });
  await page.getByTestId("milestone-0").waitFor();
  await shot(page, "07-escrow-created", { settle: 800 });
  await context.close();
}

// 3. Freelancer: submit a delivery on a pending milestone
{
  const { context, page } = await session(FREELANCER);
  await connect(page);
  await page.goto(`${BASE}/escrow/1`);
  await page.getByTestId("milestone-2").waitFor();
  await page.getByLabel("Delivery link for milestone 3").fill("https://example.com/deliveries/final-handoff");
  await shot(page, "08-freelancer-submit", { fullPage: true });
  await context.close();
}

// 4. Arbiter: resolve the disputed milestone with the split slider
{
  const { context, page } = await session(ARBITER);
  await connect(page);
  await page.goto(`${BASE}/escrow/2`);
  await page.getByTestId("milestone-0").waitFor();
  const slider = page.getByRole("slider");
  await slider.focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < 70; i++) await page.keyboard.press("ArrowRight");
  await page.getByTestId("split-preview").waitFor();
  await shot(page, "09-arbiter-resolve", { fullPage: true });
  await context.close();
}

// 5. Errors: user rejection toast, wrong network banner, insufficient USDC
{
  const { context, page } = await session(CLIENT);
  await connect(page);
  await page.goto(`${BASE}/escrow/1`);
  await page.getByTestId("milestone-0").waitFor();
  await page.evaluate(() => (window.__mockWallet.rejectNext = true));
  await page.getByTestId("milestone-2").getByRole("button", { name: "Open dispute" }).click();
  await page.getByTestId("milestone-2").getByRole("button", { name: "Freeze and escalate" }).click();
  await page.getByText("Request cancelled").first().waitFor();
  await shot(page, "10-error-user-rejected", { settle: 300 });
  await context.close();
}
{
  const { context, page } = await session(CLIENT, { chainId: 1 });
  await connect(page);
  await page.goto(`${BASE}/create`);
  await page.getByText("wrong network").first().waitFor();
  await shot(page, "11-error-wrong-network");
  await context.close();
}
{
  const { context, page } = await session(BROKE);
  await connect(page);
  await page.goto(`${BASE}/create`);
  await page.getByLabel("Freelancer address").fill(FREELANCER);
  await page.getByLabel("Arbiter address").fill(ARBITER);
  await page.getByLabel("Milestone 1 amount in USDC").fill("500");
  await page.getByLabel("Milestone 2 amount in USDC").fill("250");
  await page.getByText(/You need .* more USDC/).waitFor();
  await shot(page, "12-error-insufficient-usdc", { fullPage: true });
  await context.close();
}

// 6. Mobile
{
  const { context, page } = await session(CLIENT, { viewport: { width: 390, height: 844 } });
  await connect(page).catch(async () => {
    await page.getByRole("button", { name: "Connect wallet" }).first().click();
  });
  await page.goto(`${BASE}/escrow/1`);
  await page.getByTestId("milestone-0").waitFor();
  await shot(page, "13-mobile-detail", { fullPage: true });
  await context.close();
}

// 7. Not deployed state (second server without NEXT_PUBLIC_ESCROW_ADDRESS)
if (BASE_NOT_DEPLOYED) {
  const { context, page } = await session(CLIENT, { base: BASE_NOT_DEPLOYED });
  await page.getByText("Contract not deployed yet").waitFor();
  await shot(page, "14-not-deployed");
  await context.close();
}

await browser.close();
console.log(`\n${shots.length} screenshots in ${OUT}`);
