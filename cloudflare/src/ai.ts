/**
 * Chat provider. A Claude Pro/Max *subscription* cannot be used from a Worker (it needs the
 * `claude` CLI), so the choices are: Anthropic API key (paid per token) -> Workers AI (free
 * daily allowance) -> a plain notice.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "./env";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}
export interface AiProvider {
  readonly name: string;
  chat(system: string, history: ChatTurn[], user: string): Promise<string>;
}

/** Messages API needs strictly alternating roles starting with "user". */
export function normalizeTurns(history: ChatTurn[], user: string): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const t of [...history, { role: "user" as const, content: user }]) {
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.content += "\n" + t.content;
    else out.push({ ...t });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

class ClaudeProvider implements AiProvider {
  readonly name = "claude-api";
  private client: Anthropic;
  constructor(
    apiKey: string,
    private model: string,
  ) {
    this.client = new Anthropic({ apiKey });
  }
  async chat(system: string, history: ChatTurn[], user: string): Promise<string> {
    const resp = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system,
      messages: normalizeTurns(history, user),
      output_config: { effort: "low" },
    });
    if (resp.stop_reason === "refusal") {
      return "Bu so'rovga javob bera olmayman. Boshqacha so'rab ko'ring.";
    }
    const text = resp.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    return text || "(bo'sh javob)";
  }
}

class WorkersAiProvider implements AiProvider {
  readonly name = "workers-ai";
  constructor(private ai: Ai) {}
  async chat(system: string, history: ChatTurn[], user: string): Promise<string> {
    const messages = [{ role: "system", content: system }, ...normalizeTurns(history, user)];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const out: any = await (this.ai as any).run("@cf/meta/llama-3.1-8b-instruct", { messages, max_tokens: 700 });
    const text = typeof out?.response === "string" ? out.response.trim() : "";
    return text || "(bo'sh javob)";
  }
}

class NoAiProvider implements AiProvider {
  readonly name = "none";
  async chat(): Promise<string> {
    return (
      "Suhbat uchun AI ulanmagan. ANTHROPIC_API_KEY secret'ini qo'shing yoki wrangler.toml'da [ai] ni yoqing.\n" +
      "Buyruqlar ishlayveradi: /menu"
    );
  }
}

export function getProvider(env: Env): AiProvider {
  if (env.ANTHROPIC_API_KEY) return new ClaudeProvider(env.ANTHROPIC_API_KEY, env.CLAUDE_MODEL || "claude-sonnet-5-6");
  if (env.AI) return new WorkersAiProvider(env.AI);
  return new NoAiProvider();
}
