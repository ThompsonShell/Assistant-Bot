/** Hourly Cron Trigger: decide what is due in the owner's local time and send it exactly once. */
import { brief, dueCount, type Deps } from "./bot";
import { localParts } from "./time";

/** True only the first time a key is claimed, so a retried/duplicate cron run never double-sends. */
async function claim(d: Deps, key: string): Promise<boolean> {
  const r = await d.db
    .prepare("INSERT OR IGNORE INTO sent_log (key, at) VALUES (?, ?)")
    .bind(key, d.now().toISOString())
    .run();
  return (r.meta.changes ?? 0) === 1;
}

export async function runScheduled(d: Deps): Promise<string[]> {
  const { date, hour } = localParts(d.now(), d.cfg.tz);
  const chatId = d.cfg.ownerChatId;
  const sent: string[] = [];
  if (!chatId) return sent;

  if (hour === d.cfg.morningHour && (await claim(d, `brief:${date}`))) {
    await d.tg.send(chatId, await brief(d));
    sent.push("brief");
  }

  if (d.cfg.reviewHours.includes(hour)) {
    const n = await dueCount(d);
    if (n > 0 && (await claim(d, `review:${date}:${hour}`))) {
      await d.tg.send(chatId, {
        text: `📚 ${n} ta so'z takrorlashni kutmoqda.`,
        buttons: [[{ text: "📚 Takrorlash", data: "do:/review" }]],
      });
      sent.push("review");
    }
  }

  if (hour === d.cfg.diaryHour) {
    const entry = await d.db.prepare("SELECT 1 AS x FROM diary_entries WHERE day = ?").bind(date).first();
    if (!entry && (await claim(d, `diary:${date}`))) {
      await d.tg.send(chatId, {
        text: "📓 Bugungi kundalik hali bo'sh. Bir-ikki jumla yozasizmi?",
        buttons: [[{ text: "📓 Yozish", data: "do:/diary" }]],
      });
      sent.push("diary");
    }
  }

  // Keep the idempotency table small.
  const cutoff = new Date(d.now().getTime() - 14 * 86_400_000).toISOString();
  await d.db.prepare("DELETE FROM sent_log WHERE at < ?").bind(cutoff).run();
  return sent;
}
