import { getSettings } from "@/lib/settings";
import { getPeriodStats, getCodingStreak } from "@/lib/streaks/engine";
import { sendChannelMessage, type DiscordEmbed } from "./client";
import type { ActivityStore } from "@/lib/activity/store";
import type { Achievement, SummaryPost } from "@/lib/supabase/types";
import { EMBED_COLORS, KIND_EMOJI } from "./embeds";
import { getRandomQuote } from "@/lib/quotes";

import {
  todayInTimezone,
  yesterdayInTimezone,
  getPreviousWeekStartFromTimezone,
  getPreviousWeekEndFromTimezone,
  getPreviousMonthRangeFromTimezone,
  toDateInTimezone,
} from "@/lib/dates";

function dailyBadge(total: number): string {
  if (total >= 10) return "\u{1F525} Productive day!";
  if (total === 0) return "\u{1F4A4} Rest day";
  return "\u2728 Keep coding!";
}

function weeklyBadge(total: number): string {
  if (total >= 25) return "\u{1F680} Amazing week!";
  if (total >= 10) return "\u2728 Great week!";
  if (total > 0) return "\u{1F44D} Solid week!";
  return "\u{1F4A4} Quiet week";
}

function monthlyBadge(total: number): string {
  if (total >= 100) return "\u{1F4AF} Century month!";
  if (total >= 50) return "\u{1F680} Incredible month!";
  if (total >= 25) return "\u2728 Great month!";
  if (total > 0) return "\u{1F44D} Active month!";
  return "\u{1F4A4} Quiet month";
}

function buildStatsFields(stats: Record<string, number>): { name: string; value: string; inline: boolean }[] {
  return Object.entries(stats)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([kind, count]) => ({
      name: `${KIND_EMOJI[kind] || "\u{1F4CA}"} ${kind.replace(/_/g, " ")}`,
      value: `${count}`,
      inline: true,
    }));
}

// --- Summary builders ---

export async function buildDailySummaryEmbed(store: ActivityStore): Promise<{ embed: DiscordEmbed; total: number }> {
  const { github_username, timezone } = await getSettings();
  const avatarUrl = `https://github.com/${github_username}.png`;
  const yesterday = yesterdayInTimezone(timezone);
  const stats = await getPeriodStats(yesterday, yesterday, store);
  const total = Object.values(stats).reduce((a, b) => a + b, 0);
  const streak = await getCodingStreak(store);
  const quote = await getRandomQuote();

  const footerParts = [dailyBadge(total)];
  if (quote) footerParts.push(quote);

  const embed: DiscordEmbed = {
    title: `\u{1F4CA} Daily Summary — ${yesterday}`,
    description: `**${total}** events | Streak: **${streak}** day${streak !== 1 ? "s" : ""}`,
    color: EMBED_COLORS.SUMMARY,
    thumbnail: { url: avatarUrl },
    fields: buildStatsFields(stats),
    footer: { text: footerParts.join(" | ") },
  };

  return { embed, total };
}

export async function buildWeeklySummaryEmbed(store: ActivityStore): Promise<{ embed: DiscordEmbed; total: number }> {
  const { github_username, timezone } = await getSettings();
  const avatarUrl = `https://github.com/${github_username}.png`;
  const start = getPreviousWeekStartFromTimezone(timezone);
  const end = getPreviousWeekEndFromTimezone(timezone);
  const stats = await getPeriodStats(start, end, store);
  const total = Object.values(stats).reduce((a, b) => a + b, 0);
  const quote = await getRandomQuote();

  const activeDays = new Set((await store.eventsInRange(start, end)).map((e) => e.occurred_on)).size;

  const footerParts = [weeklyBadge(total)];
  if (quote) footerParts.push(quote);

  const embed: DiscordEmbed = {
    title: `\u{1F4C5} Weekly Summary — ${start} to ${end}`,
    description: `**${total}** events over **${activeDays}** active day${activeDays !== 1 ? "s" : ""}`,
    color: EMBED_COLORS.SUMMARY,
    thumbnail: { url: avatarUrl },
    fields: buildStatsFields(stats),
    footer: { text: footerParts.join(" | ") },
  };

  return { embed, total };
}

export async function buildMonthlySummaryEmbed(store: ActivityStore): Promise<{ embed: DiscordEmbed; total: number }> {
  const { github_username, timezone } = await getSettings();
  const avatarUrl = `https://github.com/${github_username}.png`;
  const { start, end, label } = getPreviousMonthRangeFromTimezone(timezone);
  const stats = await getPeriodStats(start, end, store);
  const total = Object.values(stats).reduce((a, b) => a + b, 0);
  const quote = await getRandomQuote();

  const footerParts = [monthlyBadge(total)];
  if (quote) footerParts.push(quote);

  const embed: DiscordEmbed = {
    title: `\u{1F4CA} Monthly Summary — ${label}`,
    description: `**${total}** events`,
    color: EMBED_COLORS.SUMMARY,
    thumbnail: { url: avatarUrl },
    fields: buildStatsFields(stats),
    footer: { text: footerParts.join(" | ") },
  };

  return { embed, total };
}

/** The weekly achievements embed, or null when none were earned in the previous week. */
export async function buildWeeklyAchievementsEmbed(
  store: ActivityStore
): Promise<{ embed: DiscordEmbed; total: number } | null> {
  const { timezone } = await getSettings();
  const start = getPreviousWeekStartFromTimezone(timezone);
  const end = getPreviousWeekEndFromTimezone(timezone);
  const all = await store.listAchievements();
  const week = all.filter((a) => {
    const day = toDateInTimezone(a.earned_at, timezone);
    return day >= start && day <= end;
  });
  if (week.length === 0) return null;

  const grouped = new Map<string, { achievement: Achievement; count: number }>();
  for (const a of week) {
    const entry = grouped.get(a.achievement_id);
    if (entry) entry.count++;
    else grouped.set(a.achievement_id, { achievement: a, count: 1 });
  }
  const lines = [...grouped.values()].map(({ achievement: a, count }) => {
    const times = count > 1 ? ` ×${count}` : "";
    return `${a.emoji || "\u{1F3C6}"} **${a.name}**${times} — ${a.description || ""}`;
  });

  const embed: DiscordEmbed = {
    title: `\u{1F3C6} Weekly Achievements — ${start} to ${end}`,
    description: lines.join("\n"),
    color: EMBED_COLORS.ACHIEVEMENT,
    footer: { text: `${week.length} new this week · ${all.length} total` },
  };
  return { embed, total: week.length };
}

type SummaryType = SummaryPost["summary_type"];

/**
 * Determine which summaries to send and return them.
 */
export async function getSummariesToSend(store: ActivityStore): Promise<
  { type: SummaryType; embed: DiscordEmbed; total: number; period: string }[]
> {
  const { timezone } = await getSettings();
  const summaries: { type: SummaryType; embed: DiscordEmbed; total: number; period: string }[] = [];
  const d = new Date();
  const tz = new Date(d.toLocaleString("en-US", { timeZone: timezone }));
  const dayOfWeek = tz.getDay(); // 0 = Sunday
  const dayOfMonth = tz.getDate();

  // Always send daily
  const daily = await buildDailySummaryEmbed(store);
  summaries.push({ type: "daily", ...daily, period: yesterdayInTimezone(timezone) });

  // Weekly on Monday
  if (dayOfWeek === 1) {
    const weekly = await buildWeeklySummaryEmbed(store);
    const weekStart = getPreviousWeekStartFromTimezone(timezone);
    summaries.push({ type: "weekly", ...weekly, period: weekStart });
    const achievements = await buildWeeklyAchievementsEmbed(store);
    if (achievements) summaries.push({ type: "weekly_achievements", ...achievements, period: weekStart });
  }

  // Monthly on the 1st
  if (dayOfMonth === 1) {
    const monthly = await buildMonthlySummaryEmbed(store);
    const { start } = getPreviousMonthRangeFromTimezone(timezone);
    summaries.push({ type: "monthly", ...monthly, period: start.slice(0, 7) });
  }

  return summaries;
}

/**
 * Post each due summary once. The (summary_type, period) row is claimed before sending,
 * so a repeated run, or a second caller, skips what is already claimed.
 */
export async function postSummaries(
  store: ActivityStore,
  channelId: string
): Promise<{ type: string; sent: boolean }[]> {
  const results: { type: string; sent: boolean }[] = [];

  for (const summary of await getSummariesToSend(store)) {
    const claimed = await store.claimSummary({
      summary_type: summary.type,
      period: summary.period,
      channel_id: channelId,
      events_count: summary.total,
    });
    if (!claimed) {
      results.push({ type: summary.type, sent: false });
      continue;
    }

    const message = await sendChannelMessage(channelId, { embeds: [summary.embed] });
    if (message) await store.setSummaryMessageId(summary.type, summary.period, message.id);
    results.push({ type: summary.type, sent: message !== null });
  }

  return results;
}
