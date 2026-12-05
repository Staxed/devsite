import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryStore } from "@/lib/activity/memory-store";
import type { NewEvent } from "@/lib/activity/store";

vi.mock("@/lib/settings", () => ({
  getSettings: async () => ({ github_username: "Staxed", github_org: "", timezone: "America/New_York", excluded_repos: [] }),
}));

import {
  getCodingStreak,
  getLongestStreak,
  getMonthlyStreak,
  getPeriodStats,
  getWeeklyStreak,
  getYearlyStreak,
} from "./engine";

let sequence = 0;
const event = (day: string, kind = "commit_pushed", value = 1): NewEvent => ({
  occurred_at: `${day}T17:00:00Z`, occurred_on: day, source: "github", category: "code", kind,
  value, unit: "count", title: "work", public_summary: null, visibility: "public", repo_visibility: "public",
  repo_hash: "h", url: null, metadata: {}, dedupe_key: `e:${sequence++}`, posted_to_discord: true,
});

async function storeWith(events: NewEvent[]) {
  const store = createMemoryStore();
  await store.upsertEvents(events);
  // Streaks and stats come from the aggregates; reading event rows would bring the egress back.
  store.eventsInRange = async () => {
    throw new Error("streaks and stats must not read event rows");
  };
  return store;
}

// Tuesday 2026-03-10, 11:00 New York
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-10T15:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("streaks from active days", () => {
  it("counts consecutive commit days ending today, ignoring days with only other kinds", async () => {
    const store = await storeWith([
      event("2026-03-10"), event("2026-03-10"), event("2026-03-09"), event("2026-03-08"),
      event("2026-03-07", "pr_opened"), event("2026-03-06"),
    ]);
    expect(await getCodingStreak(store)).toBe(3);
  });

  it("keeps a coding streak that ended yesterday and drops one that ended earlier", async () => {
    expect(await getCodingStreak(await storeWith([event("2026-03-09"), event("2026-03-08")]))).toBe(2);
    expect(await getCodingStreak(await storeWith([event("2026-03-08"), event("2026-03-07")]))).toBe(0);
  });

  it("finds the longest run of commit days across all time", async () => {
    const store = await storeWith([
      event("2024-05-01"), event("2024-05-02"), event("2024-05-03"), event("2024-05-04"),
      event("2026-03-09"), event("2026-03-10"), event("2026-03-08", "pr_opened"),
    ]);
    expect(await getLongestStreak(store)).toBe(4);
    expect(await getLongestStreak(await storeWith([]))).toBe(0);
  });

  it("counts consecutive weeks, months and years with any event", async () => {
    const store = await storeWith([
      event("2026-03-10", "pr_opened"), // week of Mar 9
      event("2026-03-04"), // week of Mar 2
      event("2026-02-25"), // week of Feb 23
      event("2026-02-03"), // week of Feb 2: breaks the weekly run
      event("2026-01-15"),
      event("2025-11-20"), // no December event: breaks the monthly run
      event("2024-06-01"),
    ]);
    expect(await getWeeklyStreak(store)).toBe(3);
    expect(await getMonthlyStreak(store)).toBe(3);
    expect(await getYearlyStreak(store)).toBe(3);
  });
});

describe("period stats", () => {
  it("sums value per kind within the range", async () => {
    const store = await storeWith([
      event("2026-03-10"), event("2026-03-10"), event("2026-03-09", "pr_opened"),
      event("2026-03-09", "habit_logged", 2.5), event("2026-03-01"),
    ]);
    expect(await getPeriodStats("2026-03-09", "2026-03-10", store)).toEqual({ commit_pushed: 2, pr_opened: 1, habit_logged: 2.5 });
    expect(await getPeriodStats("2026-04-01", "2026-04-02", store)).toEqual({});
  });
});
