export interface Env {
  DB: D1Database;
  AI?: Ai;
  // Secrets
  TELEGRAM_BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
  OWNER_CHAT_ID: string;
  ANTHROPIC_API_KEY?: string;
  // Plain vars (wrangler.toml)
  CLAUDE_MODEL?: string;
  DISPLAY_TIMEZONE?: string;
  WEATHER_CITY?: string;
  WEATHER_LAT?: string;
  WEATHER_LON?: string;
  MORNING_HOUR?: string;
  REVIEW_HOURS?: string;
  DIARY_HOUR?: string;
}

export interface Config {
  ownerChatId: string;
  tz: string;
  city: string;
  lat: number;
  lon: number;
  morningHour: number;
  reviewHours: number[];
  diaryHour: number;
}

export function loadConfig(env: Env): Config {
  return {
    ownerChatId: String(env.OWNER_CHAT_ID ?? ""),
    tz: env.DISPLAY_TIMEZONE || "UTC",
    city: env.WEATHER_CITY || "Toshkent",
    lat: Number(env.WEATHER_LAT ?? 41.3111),
    lon: Number(env.WEATHER_LON ?? 69.2797),
    morningHour: Number(env.MORNING_HOUR ?? 8),
    reviewHours: (env.REVIEW_HOURS ?? "9,14,20")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n)),
    diaryHour: Number(env.DIARY_HOUR ?? 21),
  };
}
