#!/usr/bin/env node
/**
 * One-command deploy to Cloudflare. Run on the machine where you did `wrangler login`:
 *
 *   npm run deploy                 # asks before using a paid API key / before switching Telegram
 *   npm run deploy -- --webhook    # also point Telegram at the Worker without asking
 *   npm run deploy -- --claude     # also upload ANTHROPIC_API_KEY (paid) without asking
 *
 * It reads ONLY TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID and ANTHROPIC_API_KEY from ../.env (or asks,
 * hidden), and uploads them as Worker secrets. No secret value is ever printed or written to disk.
 * Safe to run again: it reuses the database and replaces the webhook secret.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DB_NAME = "assistant-bot";
const PLACEHOLDER = "REPLACE_WITH_D1_DATABASE_ID";
const flags = new Set(process.argv.slice(2));
const interactive = Boolean(process.stdin.isTTY);
// The overrides below exist for the test suite.
const envFile = process.env.DEPLOY_ENV_FILE || join(root, "..", ".env");
const localConfig = process.env.DEPLOY_LOCAL_CONFIG || join(root, "wrangler.local.toml");
const telegramBase = process.env.TELEGRAM_API_BASE || "https://api.telegram.org";
const wranglerBin = process.env.WRANGLER_BIN || join(root, "node_modules", "wrangler", "bin", "wrangler.js");

class Stop extends Error {}
const step = (msg) => console.log(`\n== ${msg}`);

/** Run wrangler. `capture` returns stdout; `input` is piped to stdin (used for secrets). */
function wrangler(args, { capture = false, input, env = {}, allowFail = false } = {}) {
  const r = spawnSync(process.execPath, [wranglerBin, ...args], {
    cwd: root,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", ...env },
    input,
    encoding: "utf8",
    stdio: [input !== undefined ? "pipe" : capture ? "ignore" : "inherit", capture ? "pipe" : "inherit", capture ? "pipe" : "inherit"],
  });
  if (r.status !== 0 && !allowFail) {
    if (capture) process.stderr.write((r.stdout ?? "") + (r.stderr ?? ""));
    throw new Stop(`wrangler ${args.slice(0, 2).join(" ")} bajarilmadi (yuqoridagi xabarni ko'ring).`);
  }
  return { ok: r.status === 0, out: r.stdout ?? "" };
}

function parseJson(out) {
  const at = out.search(/[[{]/);
  try {
    return JSON.parse(out.slice(at));
  } catch {
    throw new Stop("wrangler javobini o'qib bo'lmadi.");
  }
}

/** Read only the named keys from a .env file; later lines win, like `source`. */
export function readEnvKeys(path, keys) {
  const found = {};
  if (!existsSync(path)) return found;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/);
    if (!m || !keys.includes(m[1])) continue;
    let v = m[2].trim();
    const quoted = v.match(/^(["'])(.*?)\1\s*(?:#.*)?$/);
    v = quoted ? quoted[2] : v.replace(/(^|\s+)#.*$/, "").trim();
    found[m[1]] = v;
  }
  return found;
}

function ask(question, { hidden = false } = {}) {
  if (!interactive) return Promise.resolve("");
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((ok) => {
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      ok(answer.trim());
    });
    muted = hidden;
  });
}
const yes = async (question) => /^(y|yes|ha)$/i.test(await ask(`${question} [y/N] `));

async function botUsername(token) {
  // The token is part of the URL: keep the URL out of every error message.
  let json;
  try {
    json = await (await fetch(`${telegramBase}/bot${token}/getMe`)).json();
  } catch {
    throw new Stop("Telegram'ga ulanib bo'lmadi (internetni tekshiring).");
  }
  if (!json.ok) throw new Stop("Telegram bu tokenni qabul qilmadi. TELEGRAM_BOT_TOKEN ni tekshiring.");
  return json.result.username;
}

function writeLocalConfig(databaseId) {
  const src = readFileSync(join(root, "wrangler.toml"), "utf8");
  // Paths in a config are relative to its own folder, so keep `main` absolute for a moved copy.
  let out = src.replace(/^main = "src\/index\.ts"$/m, `main = ${JSON.stringify(join(root, "src", "index.ts"))}`);
  out = out.replace(/^migrations_dir = "migrations"$/m, `migrations_dir = ${JSON.stringify(join(root, "migrations"))}`);
  if (databaseId) out = out.replace(PLACEHOLDER, databaseId);
  writeFileSync(localConfig, out);
}

function findDatabase() {
  const list = parseJson(wrangler(["d1", "list", "--json", "-c", localConfig], { capture: true }).out);
  return list.find((d) => d.name === DB_NAME)?.uuid;
}

function ensureDatabase() {
  const committed = readFileSync(join(root, "wrangler.toml"), "utf8");
  if (!committed.includes(PLACEHOLDER)) return writeLocalConfig();
  writeLocalConfig();
  let id = findDatabase();
  if (!id) {
    wrangler(["d1", "create", DB_NAME, "-c", localConfig], { capture: true });
    id = findDatabase();
  }
  if (!id) throw new Stop("D1 bazasi yaratilmadi.");
  writeLocalConfig(id);
}

async function healthy(url) {
  const tries = Number(process.env.DEPLOY_HEALTH_TRIES || 10);
  for (let i = 0; i < tries; i++) {
    try {
      if ((await (await fetch(`${url}/health`)).text()) === "ok") return true;
    } catch {
      /* a new workers.dev address can take a moment */
    }
    if (i < tries - 1) await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

function pollingBotRunning() {
  if (process.platform === "win32") return false;
  return spawnSync("pgrep", ["-f", "uvicorn app.main"], { stdio: "ignore" }).status === 0;
}

async function main() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 19)) {
    throw new Stop(`Node ${process.versions.node} eskirgan: wrangler Node 22.19 yoki yangirog'ini talab qiladi.`);
  }
  if (!existsSync(wranglerBin)) {
    step("Kutubxonalarni o'rnatyapman (npm install)");
    const r = spawnSync("npm", ["install"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
    if (r.status !== 0) throw new Stop("npm install bajarilmadi.");
  }

  step("Cloudflare akkauntini tekshiryapman");
  if (!wrangler(["whoami", "--json"], { capture: true, allowFail: true }).ok) {
    throw new Stop("Cloudflare'ga kirilmagan. Avval:  npx wrangler login");
  }
  console.log("Kirilgan.");

  step("Telegram sozlamalari");
  const fromFile = readEnvKeys(envFile, ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "ANTHROPIC_API_KEY"]);
  const token = fromFile.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || (await ask("Bot token (ko'rinmaydi): ", { hidden: true }));
  const chatId = fromFile.TELEGRAM_CHAT_ID || process.env.TELEGRAM_CHAT_ID || (await ask("Sizning chat id: "));
  if (!/^\d+:[\w-]+$/.test(token)) throw new Stop("TELEGRAM_BOT_TOKEN topilmadi yoki formati noto'g'ri (.env ni tekshiring).");
  if (!/^\d+$/.test(chatId)) throw new Stop("TELEGRAM_CHAT_ID shaxsiy chat id (faqat raqam) bo'lishi kerak.");
  console.log(`Bot: @${await botUsername(token)}`);

  const apiKey = fromFile.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || "";
  const useClaude = Boolean(apiKey) && (flags.has("--claude") || (await yes("ANTHROPIC_API_KEY topildi (PULLIK API). Suhbat uchun ishlatilsinmi?")));
  console.log(useClaude ? "Suhbat: Claude API (pullik)." : "Suhbat: bepul Cloudflare Workers AI.");

  step("Ma'lumotlar bazasi (D1)");
  ensureDatabase();
  wrangler(["d1", "migrations", "apply", DB_NAME, "--remote", "-c", localConfig]);

  step("Worker'ni joylayapman");
  const tmp = mkdtempSync(join(tmpdir(), "deploy-"));
  let url;
  try {
    const outputFile = join(tmp, "wrangler-output.ndjson");
    wrangler(["deploy", "-c", localConfig], { env: { WRANGLER_OUTPUT_FILE_PATH: outputFile } });
    url = readFileSync(outputFile, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((e) => e.type === "deploy")
      .flatMap((e) => e.targets ?? [])
      .find((t) => t.startsWith("https://"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (!url) throw new Stop("Worker manzili topilmadi. Cloudflare dashboard'da workers.dev subdomain yoqilganini tekshiring.");

  step("Secret'larni yuklayapman");
  const webhookSecret = randomBytes(24).toString("hex");
  const secrets = { TELEGRAM_BOT_TOKEN: token, OWNER_CHAT_ID: chatId, WEBHOOK_SECRET: webhookSecret };
  if (useClaude) {
    secrets.ANTHROPIC_API_KEY = apiKey;
  } else {
    // A key uploaded by an earlier run would keep billing: remove it when "free" is chosen.
    const list = wrangler(["secret", "list", "--format", "json", "-c", localConfig], { capture: true }).out;
    if (parseJson(list).some((s) => s.name === "ANTHROPIC_API_KEY")) secrets.ANTHROPIC_API_KEY = null;
  }
  wrangler(["secret", "bulk", "-c", localConfig], { input: JSON.stringify(secrets) });

  step("Tekshiryapman");
  console.log((await healthy(process.env.DEPLOY_HEALTH_URL || url)) ? `${url}/health -> ok` : `${url}/health hali javob bermadi; bir daqiqadan keyin brauzerda oching.`);

  step("Telegram'ni ulash (webhook)");
  if (pollingBotRunning()) console.log("DIQQAT: bu kompyuterda Python bot ishlab turibdi. Uni to'xtating, aks holda eslatmalar ikki marta keladi.");
  const connect =
    !flags.has("--no-webhook") &&
    (flags.has("--webhook") || (await yes("Python bot (lokal va serverdagi) to'xtatilgan bo'lsa, webhook'ni hozir ulaymi?")));
  if (!connect) {
    console.log("Webhook ulanmadi. Tayyor bo'lganda:  npm run deploy -- --webhook");
    return;
  }
  const r = spawnSync(process.execPath, [join(root, "scripts", "set-webhook.mjs")], {
    env: { ...process.env, TELEGRAM_BOT_TOKEN: token, WEBHOOK_SECRET: webhookSecret, WORKER_URL: url },
    stdio: "inherit",
  });
  if (r.status !== 0) throw new Stop("Webhook o'rnatilmadi.");
  console.log("\nTayyor. Telegram'da botga /start yozing.");
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error("\nXato: " + (e instanceof Stop ? e.message : e.message || "noma'lum"));
    process.exit(1);
  });
}
