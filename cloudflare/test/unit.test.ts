import { describe, expect, it } from "vitest";
import { normalizeTurns } from "../src/ai";
import { parseTask, parseWord } from "../src/bot";
import { pyRound, schedule, type Grade, type SrsCard } from "../src/srs";
import { splitText } from "../src/telegram";
import { addDays, isIsoDate, localParts } from "../src/time";
import { clothingAdvice } from "../src/weather";
import fixture from "./fixtures/srs_parity.json";

type Case = { grades: Grade[]; steps: [number, number, number, number, string][] };

describe("SM-2 parity with the Python bot", () => {
  it("matches every step of every fixture sequence", () => {
    expect((fixture as Case[]).length).toBeGreaterThan(500);
    for (const c of fixture as Case[]) {
      let card: SrsCard = { ease: 2.5, reps: 0, interval_days: 0, lapses: 0, due_date: "2026-12-01", last_reviewed: null };
      let day = "2026-12-01";
      c.grades.forEach((g, i) => {
        card = schedule(card, g, day);
        const [ease, reps, interval, lapses, due] = c.steps[i];
        const where = `${c.grades.slice(0, i + 1).join(",")}`;
        expect(card.ease, where).toBeCloseTo(ease, 9);
        expect([card.reps, card.interval_days, card.lapses, card.due_date], where).toEqual([reps, interval, lapses, due]);
        day = card.due_date;
      });
    }
  });

  it("rounds halves to even like Python", () => {
    expect([pyRound(0.5), pyRound(1.5), pyRound(2.5), pyRound(3.5), pyRound(2.4), pyRound(2.6)]).toEqual([0, 2, 2, 4, 2, 3]);
  });
});

describe("time", () => {
  it("converts UTC to the owner's local date and hour", () => {
    expect(localParts(new Date("2026-12-26T03:00:00Z"), "Asia/Tashkent")).toEqual({ date: "2026-12-26", hour: 8, minute: 0 });
    expect(localParts(new Date("2026-12-25T20:30:00Z"), "Asia/Tashkent")).toEqual({ date: "2026-12-26", hour: 1, minute: 30 });
    expect(localParts(new Date("2026-12-26T00:05:00Z"), "UTC").hour).toBe(0); // never "24"
  });
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("validates ISO dates", () => {
    expect(isIsoDate("2026-12-31")).toBe(true);
    expect(isIsoDate("2026-13-40")).toBe(false);
    expect(isIsoDate("ertaga")).toBe(false);
  });
});

describe("parsers", () => {
  it("parses words with example", () => {
    expect(parseWord("hello - salom | Hello, world")).toEqual({ word: "hello", meaning: "salom", example: "Hello, world" });
    expect(parseWord("run = yugurmoq")).toEqual({ word: "run", meaning: "yugurmoq", example: null });
    expect(parseWord("faqat bitta")).toBeNull();
  });
  it("parses task due words anywhere", () => {
    expect(parseTask("Hisobot yozish ertaga", "2026-12-25")).toEqual({ title: "Hisobot yozish", due: "2026-12-26" });
    expect(parseTask("bugun Sut olish", "2026-12-25")).toEqual({ title: "Sut olish", due: "2026-12-25" });
    expect(parseTask("Soliq 2027-01-10 to'lash", "2026-12-25")).toEqual({ title: "Soliq to'lash", due: "2027-01-10" });
    expect(parseTask("oddiy", "2026-12-25")).toEqual({ title: "oddiy", due: null });
  });
});

describe("helpers", () => {
  it("splits long Telegram text on newlines under the limit", () => {
    const text = Array.from({ length: 300 }, (_, i) => `qator ${i} ${"x".repeat(30)}`).join("\n");
    const parts = splitText(text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 4000)).toBe(true);
    expect(parts.join("\n")).toBe(text);
  });
  it("normalizes chat turns to alternating, user-first", () => {
    const out = normalizeTurns(
      [
        { role: "assistant", content: "eski javob" },
        { role: "user", content: "a" },
        { role: "user", content: "b" },
        { role: "assistant", content: "c" },
      ],
      "d",
    );
    expect(out).toEqual([
      { role: "user", content: "a\nb" },
      { role: "assistant", content: "c" },
      { role: "user", content: "d" },
    ]);
  });
  it("gives sensible clothing advice", () => {
    expect(clothingAdvice({ tempNow: -3, tMax: -1, tMin: -8, rainChance: 0 })).toContain("Qalin");
    expect(clothingAdvice({ tempNow: 20, tMax: 24, tMin: 14, rainChance: 80 })).toContain("soyabon");
  });
});
