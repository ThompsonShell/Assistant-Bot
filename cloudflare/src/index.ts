import { handleUpdate, type Deps, type TgUpdate } from "./bot";
import { getProvider } from "./ai";
import { runScheduled } from "./cron";
import { loadConfig, type Env } from "./env";
import { httpTelegram } from "./telegram";

function deps(env: Env, now: () => Date = () => new Date()): Deps {
  return {
    db: env.DB,
    tg: httpTelegram(env.TELEGRAM_BOT_TOKEN),
    ai: getProvider(env),
    cfg: loadConfig(env),
    now,
  };
}

/** Constant-time string compare for the webhook secret. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function alreadySeen(db: D1Database, updateId: number): Promise<boolean> {
  // Telegram retries a webhook that was slow or non-2xx; process each update_id at most once.
  const row = await db.prepare("SELECT v FROM kv WHERE k = 'last_update_id'").first<{ v: string }>();
  if (row && Number(row.v) >= updateId) return true;
  await db
    .prepare("INSERT INTO kv (k, v) VALUES ('last_update_id', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v")
    .bind(String(updateId))
    .run();
  return false;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return new Response("ok");
    }
    if (request.method !== "POST" || url.pathname !== "/telegram") {
      return new Response("not found", { status: 404 });
    }
    const secret = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
    if (!env.WEBHOOK_SECRET || !safeEqual(secret, env.WEBHOOK_SECRET)) {
      return new Response("forbidden", { status: 403 });
    }
    let update: TgUpdate;
    try {
      update = (await request.json()) as TgUpdate;
    } catch {
      return new Response("bad request", { status: 400 });
    }
    try {
      if (!(await alreadySeen(env.DB, update.update_id))) {
        await handleUpdate(deps(env), update);
      }
    } catch (e) {
      // Always answer 200: a non-2xx makes Telegram redeliver the same update in a loop.
      console.error("update failed:", e instanceof Error ? e.message : "unknown");
    }
    return new Response("ok");
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    try {
      // Use the trigger's own scheduled time, not "now": a delayed run still belongs to its hour.
      const at = new Date(controller.scheduledTime);
      await runScheduled(deps(env, () => at));
    } catch (e) {
      console.error("cron failed:", e instanceof Error ? e.message : "unknown");
    }
  },
} satisfies ExportedHandler<Env>;
