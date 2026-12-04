import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryStore } from "@/lib/activity/memory-store";

vi.mock("@/lib/settings", () => ({
  getSettings: async () => ({ github_username: "Staxed", github_org: "", timezone: "America/New_York", excluded_repos: [] }),
}));
vi.mock("@/lib/quotes", () => ({ getRandomQuote: async () => null }));

import { postSummaries } from "./summaries";

// Monday 2026-03-09 09:00 New York (EDT); previous week is Mar 2 – Mar 8.
const MONDAY = new Date("2026-03-09T13:00:00Z");
const TUESDAY = new Date("2026-03-10T13:00:00Z");

type Embed = { title?: string; description?: string; footer?: { text: string } };
let sent: { embeds: Embed[] }[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MONDAY);
  process.env.DISCORD_BOT_TOKEN = "bot";
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ id: `msg-${sent.length}` });
    })
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const earn = (store: ReturnType<typeof createMemoryStore>, id: string, earned_at: string, period: string) =>
  store.recordAchievement({
    achievement_id: id, name: `Name ${id}`, emoji: "🔥", description: `Desc ${id}`, earned_at, period, metadata: {},
  });

const achievementEmbeds = () => sent.flatMap((m) => m.embeds).filter((e) => e.title?.includes("Weekly Achievements"));

describe("weekly achievements summary", () => {
  it("posts once on Monday, listing the week's achievements with count and total", async () => {
    const store = createMemoryStore();
    await earn(store, "a", "2026-03-03T15:00:00Z", "2026-03-03");
    await earn(store, "a", "2026-03-04T15:00:00Z", "2026-03-04");
    await earn(store, "b", "2026-03-07T15:00:00Z", "2026-03-07");
    await earn(store, "old", "2026-02-20T15:00:00Z", "2026-02-20");
    await earn(store, "next", "2026-03-09T12:00:00Z", "2026-03-09");

    const first = await postSummaries(store, "chan");
    expect(first.find((r) => r.type === "weekly_achievements")?.sent).toBe(true);
    const [embed] = achievementEmbeds();
    expect(embed.title).toBe("🏆 Weekly Achievements — 2026-03-02 to 2026-03-08");
    expect(embed.description).toBe("🔥 **Name a** ×2 — Desc a\n🔥 **Name b** — Desc b");
    expect(embed.footer?.text).toBe("3 new this week · 5 total");

    const second = await postSummaries(store, "chan");
    expect(second.find((r) => r.type === "weekly_achievements")?.sent).toBe(false);
    expect(achievementEmbeds()).toHaveLength(1);
  });

  it("posts nothing when none were earned in the previous week", async () => {
    const store = createMemoryStore();
    await earn(store, "old", "2026-02-20T15:00:00Z", "2026-02-20");
    const results = await postSummaries(store, "chan");
    expect(results.map((r) => r.type)).not.toContain("weekly_achievements");
    expect(achievementEmbeds()).toEqual([]);
  });

  it("is not posted on other days", async () => {
    vi.setSystemTime(TUESDAY);
    const store = createMemoryStore();
    await earn(store, "a", "2026-03-03T15:00:00Z", "2026-03-03");
    await postSummaries(store, "chan");
    expect(achievementEmbeds()).toEqual([]);
  });
});
