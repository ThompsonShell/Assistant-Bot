/** The one-command deploy script, run as a real process against a fake wrangler and fake Telegram. */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readEnvKeys } from "../scripts/deploy.mjs";

const TOKEN = "111111:FAKE_TOKEN-abc";
const API_KEY = "sk-ant-FAKE-KEY";
let server: http.Server;
let base = "";
let requests: { path: string; body: any }[] = [];
let dir = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const path = req.url!.replace(/^\/bot[^/]+/, "");
      requests.push({ path, body: body ? JSON.parse(body) : undefined });
      if (path === "/health") return res.end("ok");
      const result = path === "/getMe" ? { username: "test_bot" } : path === "/getWebhookInfo" ? { url: "x", pending_update_count: 0 } : true;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: !req.url!.includes("BADTOKEN"), result }));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => {
  server.close();
});
beforeEach(() => {
  requests = [];
  dir = mkdtempSync(join(tmpdir(), "deploy-test-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(flags: string[], opts: { env?: string; extra?: Record<string, string> } = {}) {
  writeFileSync(
    join(dir, ".env"),
    opts.env ?? `OTHER_SECRET=must-not-be-read\nTELEGRAM_BOT_TOKEN=${TOKEN}\nexport TELEGRAM_CHAT_ID="4242"  # me\nANTHROPIC_API_KEY=${API_KEY}\n`,
  );
  const clean = { ...process.env };
  for (const k of ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "ANTHROPIC_API_KEY", "WEBHOOK_SECRET", "WORKER_URL"]) delete clean[k];
  const child = spawn(process.execPath, [resolve("scripts/deploy.mjs"), ...flags], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...clean,
      DEPLOY_ENV_FILE: join(dir, ".env"),
      DEPLOY_LOCAL_CONFIG: join(dir, "wrangler.local.toml"),
      DEPLOY_HEALTH_URL: base,
      DEPLOY_HEALTH_TRIES: "1",
      TELEGRAM_API_BASE: base,
      WRANGLER_BIN: resolve("test/fixtures/fake-wrangler.mjs"),
      FAKE_LOG: join(dir, "calls.ndjson"),
      ...opts.extra,
    },
  });
  let out = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (out += c));
  return new Promise<{ code: number | null; out: string }>((ok) => child.on("close", (code) => ok({ code, out })));
}
const calls = (): { args: string[]; stdin?: string }[] =>
  existsSync(join(dir, "calls.ndjson"))
    ? readFileSync(join(dir, "calls.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
    : [];
const names = () => calls().map((c) => c.args.slice(0, 2).join(" "));
const uploaded = () => JSON.parse(calls().find((c) => c.args[1] === "bulk")!.stdin!);
const setWebhook = () => requests.find((r) => r.path === "/setWebhook")?.body;

describe("readEnvKeys", () => {
  it("reads only the asked keys, handles quotes/comments, last line wins", () => {
    const f = join(dir, "x.env");
    writeFileSync(f, "# A=1\nA = first \nB=\"q # not a comment\"\nC=zzz\nexport A='second' # note\nD=v # tail\n");
    expect(readEnvKeys(f, ["A", "B", "D"])).toEqual({ A: "second", B: "q # not a comment", D: "v" });
    expect(readEnvKeys(join(dir, "none"), ["A"])).toEqual({});
  });
});

describe("npm run deploy", () => {
  it("creates the database, deploys, uploads secrets and connects the webhook", async () => {
    const committed = readFileSync("wrangler.toml", "utf8");
    const r = await run(["--webhook"]);
    expect(r.out).toContain("@test_bot");
    expect(r.code, r.out).toBe(0);
    expect(names()).toEqual([
      "whoami --json",
      "d1 list",
      "d1 create",
      "d1 list",
      "d1 migrations",
      "deploy -c",
      "secret list",
      "secret bulk",
    ]);
    const secrets = uploaded();
    expect(secrets.TELEGRAM_BOT_TOKEN).toBe(TOKEN);
    expect(secrets.OWNER_CHAT_ID).toBe("4242");
    expect(secrets.WEBHOOK_SECRET).toMatch(/^[0-9a-f]{48}$/);
    expect("ANTHROPIC_API_KEY" in secrets).toBe(false); // paid key is not used unless asked for
    expect(setWebhook()).toMatchObject({
      url: "https://assistant-bot.someone.workers.dev/telegram",
      secret_token: secrets.WEBHOOK_SECRET,
    });
    for (const secret of [TOKEN, API_KEY, secrets.WEBHOOK_SECRET, "must-not-be-read"]) expect(r.out).not.toContain(secret);
    expect(readFileSync(join(dir, "wrangler.local.toml"), "utf8")).toContain('database_id = "uuid-123"');
    expect(readFileSync("wrangler.toml", "utf8")).toBe(committed); // tracked file untouched
    expect(calls().flatMap((c) => c.args).join(" ")).not.toContain(TOKEN); // never on a command line
  });

  it("does not switch Telegram without a yes, and reuses the database on a second run", async () => {
    await run([]);
    expect(setWebhook()).toBeUndefined();
    const second = await run([]);
    expect(second.code, second.out).toBe(0);
    expect(second.out).toContain("Webhook ulanmadi");
    expect(names().filter((n) => n === "d1 create")).toHaveLength(1);
  });

  it("uploads the Claude key only with --claude, and removes an old one otherwise", async () => {
    await run(["--claude"]);
    expect(uploaded().ANTHROPIC_API_KEY).toBe(API_KEY);
    rmSync(join(dir, "calls.ndjson"));
    await run([], { extra: { FAKE_OLD_KEY: "1" } });
    expect(uploaded().ANTHROPIC_API_KEY).toBeNull();
  });

  it("stops early when not logged in to Cloudflare", async () => {
    const r = await run(["--webhook"], { extra: { FAKE_LOGGED_OUT: "1" } });
    expect(r.code).toBe(1);
    expect(r.out).toContain("npx wrangler login");
    expect(names()).toEqual(["whoami --json"]);
    expect(requests).toEqual([]);
  });

  it("stops before touching Cloudflare resources when the token or chat id is wrong", async () => {
    const bad = await run(["--webhook"], { env: "TELEGRAM_BOT_TOKEN=999:BADTOKEN\nTELEGRAM_CHAT_ID=4242\n" });
    expect(bad.code).toBe(1);
    expect(bad.out).not.toContain("BADTOKEN");
    const group = await run(["--webhook"], { env: `TELEGRAM_BOT_TOKEN=${TOKEN}\nTELEGRAM_CHAT_ID=-100123\n` });
    expect(group.code).toBe(1);
    expect(names()).toEqual(["whoami --json", "whoami --json"]);
  });
});
