#!/usr/bin/env node
/**
 * Point Telegram at the Worker (or go back to polling with --delete).
 *
 *   TELEGRAM_BOT_TOKEN=... WEBHOOK_SECRET=... WORKER_URL=https://assistant-bot.<you>.workers.dev \
 *     node scripts/set-webhook.mjs
 *   TELEGRAM_BOT_TOKEN=... node scripts/set-webhook.mjs --delete     # back to the polling bot
 *   TELEGRAM_BOT_TOKEN=... node scripts/set-webhook.mjs --info       # show current webhook
 *
 * The values come from YOUR shell environment; this script never prints the token or secret.
 */
const base = process.env.TELEGRAM_API_BASE || "https://api.telegram.org";
const token = process.env.TELEGRAM_BOT_TOKEN;
const mode = process.argv.includes("--delete") ? "delete" : process.argv.includes("--info") ? "info" : "set";

function fail(msg) {
  console.error("Xato: " + msg);
  process.exit(1);
}
if (!token) fail("TELEGRAM_BOT_TOKEN muhit o'zgaruvchisi kerak.");

async function call(method, body) {
  let res;
  try {
    res = await fetch(`${base}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    fail("Telegram'ga ulanib bo'lmadi (tarmoqni tekshiring).");
  }
  const json = await res.json().catch(() => ({}));
  if (!json.ok) fail(`${method}: ${json.description ?? "HTTP " + res.status}`);
  return json.result;
}

if (mode === "delete") {
  await call("deleteWebhook", { drop_pending_updates: false });
  console.log("Webhook o'chirildi. Endi polling botni ishga tushirishingiz mumkin.");
} else if (mode === "info") {
  const i = await call("getWebhookInfo");
  console.log(JSON.stringify({ url: i.url || null, pending: i.pending_update_count, last_error: i.last_error_message ?? null }, null, 2));
} else {
  const url = process.env.WORKER_URL;
  const secret = process.env.WEBHOOK_SECRET;
  if (!url || !/^https:\/\//.test(url)) fail("WORKER_URL (https://...) kerak.");
  if (!secret || !/^[A-Za-z0-9_-]{16,256}$/.test(secret)) fail("WEBHOOK_SECRET kerak: 16+ belgi, faqat A-Z a-z 0-9 _ - (openssl rand -hex 24).");
  await call("setWebhook", {
    url: url.replace(/\/+$/, "") + "/telegram",
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false,
  });
  const i = await call("getWebhookInfo");
  console.log("Webhook o'rnatildi:", i.url, "| kutilayotgan:", i.pending_update_count, "| xato:", i.last_error_message ?? "yo'q");
}
