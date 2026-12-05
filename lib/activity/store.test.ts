import { describe, expect, it, vi } from "vitest";

type Call = [string, ...unknown[]];
let calls: Call[];
let pages: { data?: unknown }[] = [];
let result: { data?: unknown; error?: { code?: string; message: string } | null };

vi.mock("@/lib/supabase/server", () => {
  const builder = (): unknown =>
    new Proxy(() => undefined, {
      get: (_t, prop: string) =>
        prop === "then"
          ? (resolve: (v: unknown) => void) => resolve({ data: null, error: null, ...(pages.length ? pages.shift() : result) })
          : (...args: unknown[]) => {
              calls.push([prop, ...args]);
              return builder();
            },
    });
  return {
    createAdminClient: () => ({
      from: () => builder(),
      rpc: (...args: unknown[]) => {
        calls.push(["rpc", ...args]);
        return builder();
      },
    }),
  };
});

import { createSupabaseStore } from "./store";

describe("supabase store claims", () => {
  it("claims a time range with a conditional update on posted_to_discord=false", async () => {
    calls = [];
    result = { data: [{ occurred_at: "b" }, { occurred_at: "a" }] };
    const claimed = await createSupabaseStore().claimUnhandledEvents("2026-03-10T10:00:00Z", "2026-03-10T11:00:00Z");

    expect(calls).toContainEqual(["update", { posted_to_discord: true }]);
    expect(calls).toContainEqual(["eq", "posted_to_discord", false]);
    expect(calls).toContainEqual(["gte", "occurred_at", "2026-03-10T10:00:00Z"]);
    expect(calls).toContainEqual(["lte", "occurred_at", "2026-03-10T11:00:00Z"]);
    expect(claimed.map((e) => e.occurred_at)).toEqual(["a", "b"]);
  });

  it("returns false from claimSummary on a unique violation and true on insert", async () => {
    const claim = { summary_type: "daily", period: "2026-03-10", channel_id: "c", events_count: 0 };
    calls = [];
    result = { error: { code: "23505", message: "dup" } };
    expect(await createSupabaseStore().claimSummary(claim)).toBe(false);
    result = { error: null };
    expect(await createSupabaseStore().claimSummary(claim)).toBe(true);
  });

  it("returns null from recordAchievement on a unique violation", async () => {
    result = { error: { code: "23505", message: "dup" } };
    expect(await createSupabaseStore().recordAchievement({ achievement_id: "a", period: "p" } as never)).toBeNull();
  });

  it("throws on other errors", async () => {
    result = { error: { code: "XX", message: "boom" } };
    await expect(createSupabaseStore().claimSummary({ summary_type: "daily", period: "p", channel_id: "c", events_count: 0 })).rejects.toThrow("boom");
  });

  it("pages eventsInRange past 1000 rows", async () => {
    calls = [];
    const pages = [Array.from({ length: 1000 }, (_, i) => ({ id: i })), [{ id: 1000 }]];
    const store = createSupabaseStore();
    // each awaited page takes the next entry
    result = { get data() { return pages.shift(); } } as typeof result;
    const rows = await store.eventsInRange("2026-01-01", "2026-03-10");
    expect(rows).toHaveLength(1001);
  });

  it("reads only the fields achievements use from eventsInRange", async () => {
    calls = [];
    result = { data: [] };
    await createSupabaseStore().eventsInRange("2026-01-01", "2026-03-10");
    expect(calls).toContainEqual(["select", "kind, occurred_at, occurred_on, title"]);
  });

  it("reads active days from the activity_days function, passing the kind or null", async () => {
    calls = [];
    result = { data: ["2026-03-09", "2026-03-10"] };
    const store = createSupabaseStore();
    expect(await store.activeDays("2026-03-01", "2026-03-10", "commit_pushed")).toEqual(["2026-03-09", "2026-03-10"]);
    await store.activeDays("2026-03-01", "2026-03-10");
    expect(calls).toEqual([
      ["rpc", "activity_days", { from_date: "2026-03-01", to_date: "2026-03-10", event_kind: "commit_pushed" }],
      ["rpc", "activity_days", { from_date: "2026-03-01", to_date: "2026-03-10", event_kind: null }],
    ]);
  });

  it("reads per-kind totals from the activity_kind_totals function", async () => {
    calls = [];
    result = { data: { commit_pushed: 4, pr_opened: 1 } };
    expect(await createSupabaseStore().kindTotals("2026-03-01", "2026-03-10")).toEqual({ commit_pushed: 4, pr_opened: 1 });
    expect(calls).toEqual([["rpc", "activity_kind_totals", { from_date: "2026-03-01", to_date: "2026-03-10" }]]);
  });

  it("throws when an aggregate function fails", async () => {
    result = { error: { code: "PGRST202", message: "function not found" } };
    await expect(createSupabaseStore().activeDays("2026-03-01", "2026-03-10")).rejects.toThrow(/read active days.*function not found/);
    await expect(createSupabaseStore().kindTotals("2026-03-01", "2026-03-10")).rejects.toThrow(/read kind totals.*function not found/);
  });

  it("lists achievements from the achievements table ordered by earned_at, paging past 1000 rows", async () => {
    calls = [];
    const rowPages = [Array.from({ length: 1000 }, (_, i) => ({ id: i })), [{ id: 1000 }]];
    result = { get data() { return rowPages.shift(); } } as typeof result;
    const rows = await createSupabaseStore().listAchievements();
    expect(rows).toHaveLength(1001);
    expect(calls).toContainEqual(["order", "earned_at", { ascending: true }]);
    expect(calls).toContainEqual(["range", 0, 999]);
    expect(calls).toContainEqual(["range", 1000, 1999]);
  });

  it("throws naming list achievements when the query fails", async () => {
    result = { error: { code: "XX", message: "boom" } };
    await expect(createSupabaseStore().listAchievements()).rejects.toThrow(/list achievements.*boom|boom/);
  });
});

describe("supabase store discord/line methods", () => {
  it("releases events by id and sends nothing for an empty list", async () => {
    calls = [];
    result = {};
    await createSupabaseStore().releaseEvents([]);
    expect(calls).toEqual([]);
    await createSupabaseStore().releaseEvents([1, 2]);
    expect(calls).toContainEqual(["update", { posted_to_discord: false }]);
    expect(calls).toContainEqual(["in", "id", [1, 2]]);
  });

  it("looks up stored keys in chunks of 100 and joins the results", async () => {
    calls = [];
    result = { data: [{ dedupe_key: "k" }] };
    const keys = Array.from({ length: 250 }, (_, i) => `k${i}`);
    const stored = await createSupabaseStore().findStoredKeys(keys);
    const ins = calls.filter((c) => c[0] === "in");
    expect(ins.map((c) => (c[2] as string[]).length)).toEqual([100, 100, 50]);
    expect((ins[2][2] as string[])[0]).toBe("k200");
    expect(stored).toEqual(["k", "k", "k"]);
  });

  it("sets line counts only on the event with that dedupe key", async () => {
    calls = [];
    result = {};
    await createSupabaseStore().setEventLines("key-1", 5, 2);
    expect(calls).toContainEqual(["update", { lines_added: 5, lines_removed: 2 }]);
    expect(calls).toContainEqual(["eq", "dedupe_key", "key-1"]);
  });

  it("upserts discord repos on repo_full_name with updated_at", async () => {
    calls = [];
    result = {};
    await createSupabaseStore().saveDiscordRepos([{ repo_full_name: "o/r", display_name: "R", included: true }]);
    const upsert = calls.find((c) => c[0] === "upsert");
    expect(upsert?.[1]).toEqual([
      expect.objectContaining({ repo_full_name: "o/r", display_name: "R", included: true, updated_at: expect.any(String) }),
    ]);
    expect(upsert?.[2]).toEqual({ onConflict: "repo_full_name" });
  });

  it("reads repos from github events and flags those with a private event", async () => {
    calls = [];
    result = {
      data: [
        { repo: "o/a", repo_visibility: "public" },
        { repo: "o/a", repo_visibility: "private" },
        { repo: null, repo_visibility: "public" },
        { repo: "o/b", repo_visibility: "public" },
      ],
    };
    const repos = await createSupabaseStore().listEventRepos();
    expect(calls).toContainEqual(["eq", "source", "github"]);
    expect(repos).toEqual([
      { repo_full_name: "o/a", has_private_event: true },
      { repo_full_name: "o/b", has_private_event: false },
    ]);
  });

  it("pages through event repos until a short page", async () => {
    calls = [];
    const full = Array.from({ length: 1000 }, () => ({ repo: "o/a", repo_visibility: "public" }));
    pages = [{ data: full }, { data: [{ repo: "o/b", repo_visibility: "private" }] }];
    const repos = await createSupabaseStore().listEventRepos();
    expect(calls.filter((c) => c[0] === "range")).toEqual([
      ["range", 0, 999],
      ["range", 1000, 1999],
    ]);
    expect(repos).toEqual([
      { repo_full_name: "o/a", has_private_event: false },
      { repo_full_name: "o/b", has_private_event: true },
    ]);
  });
});
