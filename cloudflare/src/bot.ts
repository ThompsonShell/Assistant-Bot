/**
 * Bot logic: pure functions over (deps, input) -> replies. No global state, so it is testable
 * with a real D1 (Miniflare) and a fake Telegram.
 */
import type { AiProvider, ChatTurn } from "./ai";
import type { Config } from "./env";
import { GRADES, schedule, type Grade, type SrsCard } from "./srs";
import type { Button, Reply, Telegram } from "./telegram";
import { addDays, isIsoDate, localParts } from "./time";
import { fetchWeather, formatWeather } from "./weather";

export interface Deps {
  db: D1Database;
  tg: Telegram;
  ai: AiProvider;
  cfg: Config;
  now: () => Date;
  fetchFn?: typeof fetch;
}

const STATE_TTL_MIN = 30;

export const MENU: Reply = {
  text: "Nima qilamiz?",
  buttons: [
    [
      { text: "📚 Takrorlash", data: "do:/review" },
      { text: "➕ Yangi so'z", data: "do:/word" },
    ],
    [
      { text: "📝 Vazifalar", data: "do:/tasks" },
      { text: "📓 Kundalik", data: "do:/diary" },
    ],
    [
      { text: "📊 Statistika", data: "do:/stats" },
      { text: "🌤 Ob-havo", data: "do:/brief" },
    ],
  ],
};

const HELP =
  "Buyruqlar:\n" +
  "/menu - tugmalar\n" +
  "/word so'z - ma'no  - yangi so'z qo'shish\n" +
  "/review - so'zlarni takrorlash (SM-2)\n" +
  "/add matn [bugun|ertaga|YYYY-MM-DD] - vazifa\n" +
  "/tasks - ochiq vazifalar, /done <raqam>\n" +
  "/diary matn - bugungi kundalik\n" +
  "/stats - statistika\n" +
  "/remember matn - menga eslatib qo'y, /memory - nimalarni eslayman\n" +
  "/brief - ob-havo va kiyim maslahati\n" +
  "Oddiy matn yozsangiz - Claude bilan suhbat.";

// ---------- small DB helpers ----------

async function getState(d: Deps, chatId: string): Promise<string | null> {
  const row = await d.db
    .prepare("SELECT state, expires_at FROM conv_state WHERE chat_id = ?")
    .bind(chatId)
    .first<{ state: string; expires_at: string }>();
  if (!row) return null;
  if (row.expires_at < d.now().toISOString()) {
    await clearState(d, chatId);
    return null;
  }
  return row.state;
}
async function setState(d: Deps, chatId: string, state: string): Promise<void> {
  const exp = new Date(d.now().getTime() + STATE_TTL_MIN * 60_000).toISOString();
  await d.db
    .prepare(
      "INSERT INTO conv_state (chat_id, state, expires_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(chat_id) DO UPDATE SET state = excluded.state, expires_at = excluded.expires_at",
    )
    .bind(chatId, state, exp)
    .run();
}
async function clearState(d: Deps, chatId: string): Promise<void> {
  await d.db.prepare("DELETE FROM conv_state WHERE chat_id = ?").bind(chatId).run();
}

const today = (d: Deps) => localParts(d.now(), d.cfg.tz).date;

// ---------- parsing ----------

/** "hello - salom | Hello, world" -> {word, meaning, example}. */
export function parseWord(text: string): { word: string; meaning: string; example: string | null } | null {
  const [main, ...ex] = text.split("|");
  const m = main.match(/^\s*(.+?)\s*(?:\s[-–—]\s|=|:)\s*(.+?)\s*$/);
  if (!m) return null;
  const example = ex.join("|").trim();
  return { word: m[1], meaning: m[2], example: example || null };
}

/** "Hisobot yozish ertaga" / "... 2026-12-31" / "... bugun" -> title + due date. */
export function parseTask(text: string, todayDate: string): { title: string; due: string | null } {
  const words = text.trim().split(/\s+/);
  let due: string | null = null;
  const kept: string[] = [];
  for (const w of words) {
    const lw = w.toLowerCase();
    if (lw === "bugun") due = todayDate;
    else if (lw === "ertaga") due = addDays(todayDate, 1);
    else if (isIsoDate(w)) due = w;
    else kept.push(w);
  }
  return { title: kept.join(" ").trim(), due };
}

// ---------- features ----------

async function addWord(d: Deps, text: string): Promise<Reply> {
  const p = parseWord(text);
  if (!p) {
    return { text: "Format: so'z - ma'no\nMasalan: hello - salom | Hello, how are you?" };
  }
  const t = today(d);
  await d.db
    .prepare("INSERT INTO vocab_cards (word, meaning, example, due_date, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(p.word, p.meaning, p.example, t, d.now().toISOString())
    .run();
  return {
    text: `✅ Qo'shildi: ${p.word} — ${p.meaning}`,
    buttons: [
      [
        { text: "➕ Yana so'z", data: "do:/word" },
        { text: "📚 Takrorlash", data: "do:/review" },
      ],
    ],
  };
}

type CardRow = SrsCard & { id: number; word: string; meaning: string; example: string | null };

async function nextDue(d: Deps): Promise<CardRow | null> {
  return d.db
    .prepare("SELECT * FROM vocab_cards WHERE due_date <= ? ORDER BY due_date, id LIMIT 1")
    .bind(today(d))
    .first<CardRow>();
}

export async function dueCount(d: Deps): Promise<number> {
  const r = await d.db
    .prepare("SELECT COUNT(*) AS n FROM vocab_cards WHERE due_date <= ?")
    .bind(today(d))
    .first<{ n: number }>();
  return r?.n ?? 0;
}

async function review(d: Deps): Promise<Reply> {
  const card = await nextDue(d);
  if (!card) {
    return {
      text: "🎉 Bugun takrorlanadigan so'z yo'q.",
      buttons: [[{ text: "➕ Yangi so'z", data: "do:/word" }]],
    };
  }
  return {
    text: `📚 ${card.word}\n\nMa'nosini eslang, so'ng javobni ko'ring.`,
    buttons: [[{ text: "👁 Javobni ko'rsatish", data: `rv:show:${card.id}` }]],
  };
}

async function showAnswer(d: Deps, id: number): Promise<Reply> {
  const card = await d.db.prepare("SELECT * FROM vocab_cards WHERE id = ?").bind(id).first<CardRow>();
  if (!card) return { text: "Bu so'z topilmadi." };
  const ex = card.example ? `\n💬 ${card.example}` : "";
  const g = (grade: Grade, label: string): Button => ({ text: label, data: `rv:g:${id}:${grade}` });
  return {
    text: `📚 ${card.word}\n➡️ ${card.meaning}${ex}\n\nQanchalik esladingiz?`,
    buttons: [[g("again", "❌ Unutdim"), g("hard", "😓 Qiyin")], [g("good", "👍 Yaxshi"), g("easy", "⚡ Oson")]],
  };
}

async function grade(d: Deps, id: number, gradeName: string): Promise<Reply[]> {
  if (!(gradeName in GRADES)) return [{ text: "Noma'lum baho." }];
  const card = await d.db.prepare("SELECT * FROM vocab_cards WHERE id = ?").bind(id).first<CardRow>();
  if (!card) return [{ text: "Bu so'z topilmadi." }];
  const next = schedule(card, gradeName as Grade, today(d));
  await d.db
    .prepare(
      "UPDATE vocab_cards SET ease=?, reps=?, interval_days=?, lapses=?, due_date=?, last_reviewed=? WHERE id=?",
    )
    .bind(next.ease, next.reps, next.interval_days, next.lapses, next.due_date, next.last_reviewed, id)
    .run();
  const when = next.interval_days === 0 ? "bugun yana" : `${next.interval_days} kundan keyin`;
  return [{ text: `Keyingi takror: ${when}.` }, await review(d)];
}

async function addTask(d: Deps, text: string): Promise<Reply> {
  const { title, due } = parseTask(text, today(d));
  if (!title) return { text: "Vazifa matnini yozing: /add Hisobot yozish ertaga" };
  await d.db
    .prepare("INSERT INTO tasks (title, due_date, created_at) VALUES (?, ?, ?)")
    .bind(title, due, d.now().toISOString())
    .run();
  return { text: `📝 Vazifa qo'shildi: ${title}${due ? ` (${due})` : ""}`, buttons: [[{ text: "📝 Vazifalar", data: "do:/tasks" }]] };
}

async function listTasks(d: Deps): Promise<Reply> {
  const { results } = await d.db
    .prepare("SELECT id, title, due_date FROM tasks WHERE done = 0 ORDER BY due_date IS NULL, due_date, id LIMIT 20")
    .all<{ id: number; title: string; due_date: string | null }>();
  if (!results.length) {
    return { text: "Ochiq vazifa yo'q 🎉", buttons: [[{ text: "➕ Vazifa qo'shish", data: "do:/add" }]] };
  }
  const t = today(d);
  const lines = results.map((r) => {
    const late = r.due_date && r.due_date < t ? " ⚠️ kechikkan" : "";
    return `${r.id}. ${r.title}${r.due_date ? ` (${r.due_date})` : ""}${late}`;
  });
  const buttons: Button[][] = [];
  for (let i = 0; i < Math.min(results.length, 8); i += 4) {
    buttons.push(results.slice(i, i + 4).map((r) => ({ text: `✅ ${r.id}`, data: `dn:${r.id}` })));
  }
  buttons.push([{ text: "➕ Vazifa qo'shish", data: "do:/add" }]);
  return { text: "📝 Ochiq vazifalar:\n" + lines.join("\n"), buttons };
}

async function doneTask(d: Deps, id: number): Promise<Reply> {
  const r = await d.db
    .prepare("UPDATE tasks SET done = 1, done_at = ? WHERE id = ? AND done = 0")
    .bind(d.now().toISOString(), id)
    .run();
  if (!r.meta.changes) return { text: `Ochiq vazifa topilmadi: ${id}` };
  return { text: `✅ Bajarildi: #${id}`, buttons: [[{ text: "📝 Vazifalar", data: "do:/tasks" }]] };
}

async function saveDiary(d: Deps, text: string): Promise<Reply> {
  const t = today(d);
  await d.db
    .prepare(
      "INSERT INTO diary_entries (day, text, updated_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(day) DO UPDATE SET text = diary_entries.text || char(10) || excluded.text, updated_at = excluded.updated_at",
    )
    .bind(t, text, d.now().toISOString())
    .run();
  return { text: `📓 Kundalikka yozildi (${t}).`, buttons: [[{ text: "📊 Statistika", data: "do:/stats" }]] };
}

async function stats(d: Deps): Promise<Reply> {
  const t = today(d);
  const week = addDays(t, -6);
  const [cards, due, mastered, diary, open, done] = await Promise.all([
    d.db.prepare("SELECT COUNT(*) AS n FROM vocab_cards").first<{ n: number }>(),
    d.db.prepare("SELECT COUNT(*) AS n FROM vocab_cards WHERE due_date <= ?").bind(t).first<{ n: number }>(),
    d.db.prepare("SELECT COUNT(*) AS n FROM vocab_cards WHERE interval_days >= 21").first<{ n: number }>(),
    d.db.prepare("SELECT COUNT(*) AS n FROM diary_entries WHERE day >= ?").bind(week).first<{ n: number }>(),
    d.db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE done = 0").first<{ n: number }>(),
    d.db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE done = 1").first<{ n: number }>(),
  ]);
  return {
    text:
      `📊 Statistika (${t})\n` +
      `📚 So'zlar: ${cards?.n ?? 0} ta, bugun takror: ${due?.n ?? 0}, o'zlashtirilgan (21+ kun): ${mastered?.n ?? 0}\n` +
      `📓 Kundalik (7 kun): ${diary?.n ?? 0}/7\n` +
      `📝 Vazifalar: ${open?.n ?? 0} ochiq, ${done?.n ?? 0} bajarilgan`,
  };
}

export async function brief(d: Deps): Promise<Reply> {
  let weatherLine: string;
  try {
    weatherLine = formatWeather(d.cfg.city, await fetchWeather(d.cfg.lat, d.cfg.lon, d.fetchFn));
  } catch {
    weatherLine = "🌤 Ob-havoni hozir ololmadim.";
  }
  const t = today(d);
  const tasks = await d.db
    .prepare("SELECT title FROM tasks WHERE done = 0 AND due_date IS NOT NULL AND due_date <= ? ORDER BY due_date LIMIT 5")
    .bind(t)
    .all<{ title: string }>();
  const due = await dueCount(d);
  const parts = [weatherLine];
  if (tasks.results.length) parts.push("📝 Bugungi/kechikkan vazifalar:\n" + tasks.results.map((r) => `• ${r.title}`).join("\n"));
  if (due) parts.push(`📚 Takrorlanadigan so'zlar: ${due}`);
  return {
    text: `☀️ Xayrli tong!\n\n` + parts.join("\n\n"),
    buttons: due ? [[{ text: "📚 Takrorlash", data: "do:/review" }]] : undefined,
  };
}

async function remember(d: Deps, fact: string): Promise<Reply> {
  await d.db.prepare("INSERT INTO memory_facts (fact, created_at) VALUES (?, ?)").bind(fact, d.now().toISOString()).run();
  return { text: "🧠 Eslab qoldim." };
}
async function memoryList(d: Deps): Promise<Reply> {
  const { results } = await d.db.prepare("SELECT id, fact FROM memory_facts ORDER BY id DESC LIMIT 30").all<{ id: number; fact: string }>();
  if (!results.length) return { text: "Hozircha hech narsa eslab qolmaganman. /remember matn" };
  return { text: "🧠 Eslab qolganlarim:\n" + results.map((r) => `• ${r.fact}`).join("\n") };
}

// ---------- chat ----------

async function systemPrompt(d: Deps): Promise<string> {
  const { results } = await d.db.prepare("SELECT fact FROM memory_facts ORDER BY id DESC LIMIT 30").all<{ fact: string }>();
  const lp = localParts(d.now(), d.cfg.tz);
  const facts = results.length ? "\nEgasi haqida eslab qolingan faktlar:\n" + results.map((r) => `- ${r.fact}`).join("\n") : "";
  return (
    "Sen egasining shaxsiy Telegram yordamchisisan. O'zbek tilida, qisqa va aniq javob ber (agar foydalanuvchi boshqa tilda yozsa, o'sha tilda)." +
    ` Bugun: ${lp.date}, vaqt zonasi ${d.cfg.tz}.` +
    " Bot buyruqlari: /word /review /add /tasks /done /diary /stats /remember /memory /brief /menu." +
    " Muhim: bu Cloudflare versiyasida Jira, GitHub bildirishnomalari, yangiliklar va qog'oz kundalik rasmi hozircha YO'Q; ulardan foydalanish mumkin deb va'da berma." +
    facts
  );
}

async function chat(d: Deps, text: string): Promise<Reply> {
  const { results } = await d.db
    .prepare("SELECT role, content FROM chat_messages ORDER BY id DESC LIMIT 10")
    .all<ChatTurn>();
  const history = results.reverse();
  let answer: string;
  try {
    answer = await d.ai.chat(await systemPrompt(d), history, text);
  } catch (e) {
    console.error("ai error:", e instanceof Error ? e.message : "unknown");
    return { text: "AI hozir javob bera olmadi. Birozdan keyin urinib ko'ring.", buttons: [[{ text: "📋 Menyu", data: "do:/menu" }]] };
  }
  const now = d.now().toISOString();
  await d.db.batch([
    d.db.prepare("INSERT INTO chat_messages (role, content, created_at) VALUES ('user', ?, ?)").bind(text, now),
    d.db.prepare("INSERT INTO chat_messages (role, content, created_at) VALUES ('assistant', ?, ?)").bind(answer, now),
    d.db.prepare("DELETE FROM chat_messages WHERE id <= (SELECT MAX(id) FROM chat_messages) - 200"),
  ]);
  return { text: answer };
}

// ---------- routing ----------

async function command(d: Deps, chatId: string, cmd: string, args: string): Promise<Reply[]> {
  switch (cmd) {
    case "/start":
    case "/menu":
      return [MENU];
    case "/help":
      return [{ text: HELP, buttons: MENU.buttons }];
    case "/word":
      if (args) return [await addWord(d, args)];
      await setState(d, chatId, "word");
      return [{ text: "So'z va ma'noni yuboring:\nhello - salom | Hello, how are you?" }];
    case "/review":
      return [await review(d)];
    case "/add":
      if (args) return [await addTask(d, args)];
      await setState(d, chatId, "task");
      return [{ text: "Vazifa matnini yozing (oxirida bugun / ertaga / YYYY-MM-DD bo'lishi mumkin):" }];
    case "/tasks":
      return [await listTasks(d)];
    case "/done": {
      const id = Number(args);
      return [Number.isInteger(id) && id > 0 ? await doneTask(d, id) : { text: "Raqam yozing: /done 3" }];
    }
    case "/diary":
      if (args) return [await saveDiary(d, args)];
      await setState(d, chatId, "diary");
      return [{ text: "📓 Bugun nimalar qildingiz? Bitta xabarda yozing:" }];
    case "/stats":
      return [await stats(d)];
    case "/brief":
      return [await brief(d)];
    case "/remember":
      return [args ? await remember(d, args) : { text: "Nimani eslab qolay? /remember matn" }];
    case "/memory":
      return [await memoryList(d)];
    case "/cancel":
      await clearState(d, chatId);
      return [{ text: "Bekor qilindi.", buttons: MENU.buttons }];
    default:
      return [{ text: "Bunday buyruq yo'q. /help", buttons: MENU.buttons }];
  }
}

export async function handleText(d: Deps, chatId: string, text: string): Promise<Reply[]> {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("/")) {
    const [head, ...rest] = trimmed.split(/\s+/);
    const cmd = head.toLowerCase().replace(/@\w+$/, "");
    if (cmd !== "/cancel") await clearState(d, chatId); // a new command abandons any open question
    return command(d, chatId, cmd, rest.join(" ").trim());
  }
  const state = await getState(d, chatId);
  if (state) {
    await clearState(d, chatId);
    if (state === "word") return [await addWord(d, trimmed)];
    if (state === "task") return [await addTask(d, trimmed)];
    if (state === "diary") return [await saveDiary(d, trimmed)];
  }
  return [await chat(d, trimmed)];
}

export async function handleCallback(d: Deps, chatId: string, data: string): Promise<Reply[]> {
  if (data.startsWith("do:")) return handleText(d, chatId, data.slice(3));
  const parts = data.split(":");
  if (parts[0] === "rv" && parts[1] === "show") return [await showAnswer(d, Number(parts[2]))];
  if (parts[0] === "rv" && parts[1] === "g") return grade(d, Number(parts[2]), parts[3]);
  if (parts[0] === "dn") return [await doneTask(d, Number(parts[1]))];
  return [{ text: "Noma'lum tugma." }];
}

// ---------- Telegram update entry ----------

interface TgUpdate {
  update_id: number;
  message?: { chat: { id: number }; from?: { id: number }; text?: string; photo?: unknown };
  callback_query?: { id: string; data?: string; from: { id: number }; message?: { chat: { id: number } } };
}

/** Process one update. Anything not from the owner is ignored silently (no replies to strangers). */
export async function handleUpdate(d: Deps, update: TgUpdate): Promise<void> {
  const owner = d.cfg.ownerChatId;
  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = String(cq.message?.chat.id ?? "");
    if (!owner || chatId !== owner || String(cq.from.id) !== owner) return;
    await d.tg.answerCallback(cq.id).catch(() => undefined);
    for (const r of await handleCallback(d, chatId, cq.data ?? "")) await d.tg.send(chatId, r);
    return;
  }
  const msg = update.message;
  if (!msg) return;
  const chatId = String(msg.chat.id);
  if (!owner || chatId !== owner || String(msg.from?.id ?? "") !== owner) return;
  if (typeof msg.text !== "string") {
    if (msg.photo) {
      await d.tg.send(chatId, { text: "Rasmlar Cloudflare versiyasida hozircha qo'llab-quvvatlanmaydi (qog'oz kundalik keyingi bosqichda)." });
    }
    return;
  }
  for (const r of await handleText(d, chatId, msg.text)) await d.tg.send(chatId, r);
}

export type { TgUpdate };
