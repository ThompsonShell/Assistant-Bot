/** Minimal Telegram Bot API client (webhook mode: we only send, Telegram pushes updates to us). */
export interface Button {
  text: string;
  data: string; // callback_data, max 64 bytes
}
export interface Reply {
  text: string;
  buttons?: Button[][];
}
export interface Telegram {
  send(chatId: string | number, reply: Reply): Promise<void>;
  answerCallback(callbackId: string, text?: string): Promise<void>;
}

const MAX_LEN = 4000; // Telegram limit is 4096 characters

export function splitText(text: string): string[] {
  if (text.length <= MAX_LEN) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > MAX_LEN) {
    let cut = rest.lastIndexOf("\n", MAX_LEN);
    if (cut < MAX_LEN / 2) cut = MAX_LEN;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export class TelegramError extends Error {}

export function httpTelegram(token: string, fetchFn: typeof fetch = fetch): Telegram {
  async function call(method: string, body: unknown): Promise<void> {
    // The token is part of the URL: never put the URL (or token) into an error message.
    const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let desc = "";
      try {
        desc = ((await res.json()) as { description?: string }).description ?? "";
      } catch {
        /* ignore */
      }
      throw new TelegramError(`Telegram ${method} failed: HTTP ${res.status} ${desc}`.trim());
    }
  }
  return {
    async send(chatId, reply) {
      const chunks = splitText(reply.text);
      for (let i = 0; i < chunks.length; i++) {
        const last = i === chunks.length - 1;
        const markup =
          last && reply.buttons?.length
            ? {
                inline_keyboard: reply.buttons.map((row) =>
                  row.map((b) => ({ text: b.text, callback_data: b.data })),
                ),
              }
            : undefined;
        await call("sendMessage", {
          chat_id: chatId,
          text: chunks[i],
          ...(markup ? { reply_markup: markup } : {}),
        });
      }
    },
    async answerCallback(callbackId, text) {
      await call("answerCallbackQuery", { callback_query_id: callbackId, ...(text ? { text } : {}) });
    },
  };
}
