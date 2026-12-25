/**
 * End-to-end: the real bundled Worker (what `wrangler deploy` uploads) runs in workerd via
 * Miniflare with a real local D1. Telegram, Anthropic and Open-Meteo are answered by a fake
 * outbound service that records every call.
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, localParts } from "../src/time";

const OWNER = "4242";
const SECRET = "test-webhook-secret";
const TOKEN = "123456:TEST-TOKEN";
const API_KEY = "sk-ant-TEST-KEY";

interface Call {
  host: string;
  path: string;
  body: any;
  headers: Record<string, string>;
}
let calls: Call[] = [];
let telegramStatus = 200;
let mf: Miniflare;
let updateId = 1000;

const WEATHER = {
  current: { temperature_2m: 3.2 },
  daily: { temperature_2m_max: [6.4], temperature_2m_min: [-1.1], precipitation_probability_max: [70] },
};
const CLAUDE = {
  id: "msg_test",
  type: "message",
  role: "assistant",
  model: "claude-sonnet-5-6",
  content: [{ type: "text", text: "Salom! Men Claude." }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function outbound(req: Request): Promise<any> {
  const url = new URL(req.url);
  const text = await req.text();
  let body: any = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    /* not json */
  }
  calls.push({ host: url.host, path: url.pathname, body, headers: Object.fromEntries(req.headers) });
  if (url.host === "api.telegram.org") {
    return Response.json(telegramStatus === 200 ? { ok: true, result: {} } : { ok: false, description: "boom" }, { status: telegramStatus });
  }
  if (url.host === "api.anthropic.com") return Response.json(CLAUDE);
  if (url.host === "api.open-meteo.com") return Response.json(WEATHER);
  return new Response("unexpected host " + url.host, { status: 500 });
}

const sent = () => calls.filter((c) => c.host === "api.telegram.org" && c.path.endsWith("/sendMessage")).map((c) => c.body);
const lastText = () => sent().at(-1)?.text as string;
const buttons = (m: any): string[] => (m?.reply_markup?.inline_keyboard ?? []).flat().map((b: any) => b.callback_data);

async function post(update: object, secret: string | null = SECRET) {
  return mf.dispatchFetch("http://bot.test/telegram", {
    method: "POST",
    headers: { "content-type": "application/json", ...(secret === null ? {} : { "x-telegram-bot-api-secret-token": secret }) },
    body: JSON.stringify(update),
  });
}
const say = (text: string, chat = Number(OWNER)) =>
  post({ update_id: ++updateId, message: { chat: { id: chat }, from: { id: chat }, text } });
const tap = (data: string, chat = Number(OWNER)) =>
  post({ update_id: ++updateId, callback_query: { id: "cb" + updateId, data, from: { id: chat }, message: { chat: { id: chat } } } });

async function db() {
  return mf.getD1Database("DB");
}
async function cron(iso: string) {
  const w = await mf.getWorker();
  await w.scheduled({ scheduledTime: new Date(iso), cron: "0 * * * *" } as any);
}
const localToday = () => localParts(new Date(), "Asia/Tashkent").date;

beforeAll(async () => {
  execSync("npx wrangler deploy --dry-run --outdir dist", { stdio: "ignore", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  mf = new Miniflare({
    modules: true,
    scriptPath: "dist/index.js",
    compatibilityDate: "2026-08-01",
    d1Databases: { DB: "e2e" },
    bindings: {
      TELEGRAM_BOT_TOKEN: TOKEN,
      WEBHOOK_SECRET: SECRET,
      OWNER_CHAT_ID: OWNER,
      ANTHROPIC_API_KEY: API_KEY,
      CLAUDE_MODEL: "claude-sonnet-5-6",
      DISPLAY_TIMEZONE: "Asia/Tashkent",
      WEATHER_CITY: "Toshkent",
      WEATHER_LAT: "41.3111",
      WEATHER_LON: "69.2797",
      MORNING_HOUR: "8",
      REVIEW_HOURS: "9,14,20",
      DIARY_HOUR: "21",
    },
    outboundService: outbound,
  });
  const d = await db();
  const sql = readFileSync("migrations/0001_init.sql", "utf8")
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  for (const stmt of sql.split(";").map((s) => s.trim()).filter(Boolean)) await d.prepare(stmt).run();
});

afterAll(async () => {
  await mf?.dispose();
});

beforeEach(async () => {
  calls = [];
  telegramStatus = 200;
  const d = await db();
  for (const t of ["vocab_cards", "tasks", "diary_entries", "chat_messages", "memory_facts", "conv_state", "sent_log", "kv"]) {
    await d.prepare(`DELETE FROM ${t}`).run();
  }
});

describe("webhook security", () => {
  it("serves /health and 404s elsewhere", async () => {
    expect(await (await mf.dispatchFetch("http://bot.test/health")).text()).toBe("ok");
    expect((await mf.dispatchFetch("http://bot.test/telegram")).status).toBe(404);
    expect((await mf.dispatchFetch("http://bot.test/other", { method: "POST" })).status).toBe(404);
  });
  it("rejects a missing or wrong secret token without doing anything", async () => {
    expect((await say("/start").then(() => post({ update_id: 1, message: { chat: { id: 4242 }, from: { id: 4242 }, text: "/start" } }, null))).status).toBe(403);
    expect((await post({ update_id: 2 }, "wrong")).status).toBe(403);
    expect((await post({ update_id: 3 }, SECRET.slice(0, -1))).status).toBe(403);
  });
  it("ignores strangers completely (no reply, no DB write)", async () => {
    calls = [];
    expect((await say("/start", 999)).status).toBe(200);
    expect((await say("/word a - b", 999)).status).toBe(200);
    expect((await tap("do:/tasks", 999)).status).toBe(200);
    expect(calls).toHaveLength(0);
    expect((await (await db()).prepare("SELECT COUNT(*) AS n FROM vocab_cards").first<{ n: number }>())!.n).toBe(0);
  });
  it("rejects invalid JSON with 400", async () => {
    const r = await mf.dispatchFetch("http://bot.test/telegram", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": SECRET },
      body: "{not json",
    });
    expect(r.status).toBe(400);
  });
  it("processes a retried update_id only once", async () => {
    const u = { update_id: 777777, message: { chat: { id: 4242 }, from: { id: 4242 }, text: "/menu" } };
    await post(u);
    await post(u);
    expect(sent()).toHaveLength(1);
  });
  it("still answers 200 when Telegram itself fails", async () => {
    telegramStatus = 500;
    expect((await say("/menu")).status).toBe(200);
  });
});

describe("menu and vocabulary", () => {
  it("shows the menu with buttons", async () => {
    await say("/start");
    expect(buttons(sent()[0])).toEqual(expect.arrayContaining(["do:/review", "do:/word", "do:/tasks", "do:/diary", "do:/stats", "do:/brief"]));
  });

  it("add word -> review -> reveal -> grade schedules the next review (SM-2)", async () => {
    await say("/word hello - salom | Hello, world");
    expect(lastText()).toContain("Qo'shildi");
    await say("/review");
    expect(lastText()).toContain("hello");
    expect(lastText()).not.toContain("salom");
    const reveal = buttons(sent().at(-1)).find((b) => b.startsWith("rv:show:"))!;
    await tap(reveal);
    expect(lastText()).toContain("salom");
    expect(lastText()).toContain("Hello, world");
    const good = buttons(sent().at(-1)).find((b) => b.endsWith(":good"))!;
    await tap(good);
    const texts = sent().map((m) => m.text);
    expect(texts.some((t: string) => t.includes("1 kundan keyin"))).toBe(true);
    expect(lastText()).toContain("takrorlanadigan so'z yo'q");
    const row = (await (await db()).prepare("SELECT * FROM vocab_cards").first<any>())!;
    expect([row.reps, row.interval_days, row.due_date]).toEqual([1, 1, addDays(localToday(), 1)]);
  });

  it("'again' keeps the card due today", async () => {
    await say("/word cat - mushuk");
    await say("/review");
    const id = buttons(sent().at(-1))[0].split(":")[2];
    await tap(`rv:g:${id}:again`);
    const row = (await (await db()).prepare("SELECT * FROM vocab_cards").first<any>())!;
    expect([row.reps, row.lapses, row.due_date]).toEqual([0, 1, localToday()]);
    expect(lastText()).toContain("cat"); // comes straight back
  });

  it("guided flow: /word without args, then the next plain message is the word", async () => {
    await say("/word");
    expect(lastText()).toContain("so'z va ma'no".replace("so'z", "So'z")) ;
    calls = [];
    await say("apple - olma");
    expect(lastText()).toContain("apple");
    expect(calls.some((c) => c.host === "api.anthropic.com")).toBe(false); // not sent to the AI
    expect((await (await db()).prepare("SELECT COUNT(*) AS n FROM vocab_cards").first<{ n: number }>())!.n).toBe(1);
  });

  it("a new command abandons an open question", async () => {
    await say("/word");
    await say("/stats");
    calls = [];
    await say("salom");
    expect(calls.some((c) => c.host === "api.anthropic.com")).toBe(true); // went to chat, not into the word flow
  });
});

describe("tasks, diary, stats", () => {
  it("add, list, complete tasks", async () => {
    await say("/add Hisobot yozish ertaga");
    expect(lastText()).toContain(addDays(localToday(), 1));
    await say("/tasks");
    expect(lastText()).toContain("Hisobot yozish");
    await tap("dn:1");
    expect(lastText()).toContain("Bajarildi");
    await say("/tasks");
    expect(lastText()).toContain("Ochiq vazifa yo'q");
    await say("/done 99");
    expect(lastText()).toContain("topilmadi");
  });

  it("diary entries for the same day are appended", async () => {
    await say("/diary Ertalab yugurdim");
    await say("/diary Kechqurun kitob o'qidim");
    const row = (await (await db()).prepare("SELECT * FROM diary_entries").first<any>())!;
    expect(row.day).toBe(localToday());
    expect(row.text).toBe("Ertalab yugurdim\nKechqurun kitob o'qidim");
  });

  it("stats count everything", async () => {
    await say("/word a - b");
    await say("/add t");
    await say("/diary x");
    await say("/stats");
    expect(lastText()).toContain("So'zlar: 1 ta");
    expect(lastText()).toContain("Kundalik (7 kun): 1/7");
    expect(lastText()).toContain("1 ochiq");
  });
});

describe("chat with Claude", () => {
  it("sends memory + history to the Anthropic API and keeps the conversation", async () => {
    await say("/remember Men Toshkentda yashayman");
    await say("Salom, kimsan?");
    const call = calls.find((c) => c.host === "api.anthropic.com")!;
    expect(call.path).toBe("/v1/messages");
    expect(call.headers["authorization"]).toBe(`Bearer ${API_KEY}`); // SDK 1.x sends the key as a bearer token
    expect(call.body.output_config).toEqual({ effort: "low" });
    expect(call.body.model).toBe("claude-sonnet-5-6");
    expect(call.body.system).toContain("Men Toshkentda yashayman");
    expect(call.body.system).toContain(localToday());
    expect(call.body.messages).toEqual([{ role: "user", content: "Salom, kimsan?" }]);
    expect(lastText()).toBe("Salom! Men Claude.");

    calls = [];
    await say("Yana bir savol");
    const second = calls.find((c) => c.host === "api.anthropic.com")!;
    expect(second.body.messages.map((m: any) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("never leaks secrets into anything sent to Telegram", async () => {
    await say("Salom");
    await say("/memory");
    const all = JSON.stringify(sent());
    expect(all).not.toContain(API_KEY);
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain(SECRET);
  });
});

describe("cron triggers (UTC -> Asia/Tashkent = UTC+5)", () => {
  it("sends the morning brief at 08:00 local, exactly once", async () => {
    await say("/word hello - salom");
    calls = [];
    await cron("2026-12-26T03:00:00Z"); // 08:00 Tashkent
    expect(calls.some((c) => c.host === "api.open-meteo.com")).toBe(true);
    const m = sent();
    expect(m).toHaveLength(1);
    expect(m[0].chat_id).toBe(OWNER);
    expect(m[0].text).toContain("Xayrli tong");
    expect(m[0].text).toContain("soyabon"); // 70% rain
    await cron("2026-12-26T03:00:00Z"); // duplicate delivery of the same trigger
    expect(sent()).toHaveLength(1);
  });

  it("stays quiet at hours with nothing scheduled", async () => {
    await cron("2026-12-26T06:00:00Z"); // 11:00 local
    expect(sent()).toHaveLength(0);
  });

  it("nudges about due words only when some are due", async () => {
    await cron("2026-12-26T04:00:00Z"); // 09:00 local, nothing due
    expect(sent()).toHaveLength(0);
    await (await db())
      .prepare("INSERT INTO vocab_cards (word, meaning, due_date, created_at) VALUES ('a','b','2026-12-01','x')")
      .run();
    await cron("2026-12-26T04:00:00Z");
    expect(sent()).toHaveLength(1);
    expect(sent()[0].text).toContain("1 ta so'z");
    expect(buttons(sent()[0])).toContain("do:/review");
  });

  it("asks for the diary at 21:00 local only if today's is empty", async () => {
    await cron("2026-12-26T16:00:00Z"); // 21:00 local
    expect(sent()).toHaveLength(1);
    expect(sent()[0].text).toContain("kundalik");
    calls = [];
    await (await db()).prepare("INSERT INTO diary_entries (day, text, updated_at) VALUES ('2026-12-27','x','x')").run();
    await cron("2027-12-27T16:00:00Z".replace("2027", "2026")); // 2026-12-27 21:00 local, diary exists
    expect(sent()).toHaveLength(0);
  });
});
