import type { AppState, Profile } from './types';

export const SOLVE_HISTORY_URL = 'https://leetcode.com/api/problems/all/';
export const SOLVE_HISTORY_LIMIT = 15 * 1024 * 1024;

type HistoryState = Pick<AppState, 'username' | 'profile' | 'acceptedQuestions'>;

export const accountKey = (username?: string) => username ? `leetcode:${username.trim().toLowerCase()}` : 'local';

export function accountProfile(state: HistoryState): Profile | undefined {
  return state.username && state.profile && accountKey(state.username) === accountKey(state.profile.username)
    ? state.profile : undefined;
}

export function rememberAccepted(state: HistoryState, newSlugs: Iterable<string> = []): AppState['acceptedQuestions'] {
  if (!state.username) return state.acceptedQuestions;
  const key = accountKey(state.username);
  const previous = state.acceptedQuestions?.[key] ?? [];
  const recent = accountProfile(state)?.recent.map((submission) => submission.slug) ?? [];
  const accepted = [...new Set([...previous, ...recent, ...newSlugs].filter((slug) => !!slug))];
  return accepted.length === previous.length ? state.acceptedQuestions : { ...state.acceptedQuestions, [key]: accepted };
}

export function acceptedSlugs(state: HistoryState): string[] {
  return rememberAccepted(state)?.[accountKey(state.username)] ?? [];
}

export function solvedByTopic(state: HistoryState): Map<string, number> | undefined {
  const profile = accountProfile(state);
  if (profile?.acceptedProblemCount === 0) return new Map();
  if (!profile?.topicCountsAvailable) return undefined;
  const counts = new Map<string, number>();
  for (const { slug, solved } of profile.skills) {
    counts.set(slug, Math.max(counts.get(slug) ?? 0, solved));
  }
  return counts;
}

export function canVerifyUnsolved(state: HistoryState, topic: string): boolean {
  const count = accountProfile(state)?.acceptedProblemCount;
  if (count !== undefined && count === acceptedSlugs(state).length) return true;
  const topics = solvedByTopic(state);
  return topics !== undefined && (topics.get(topic) ?? 0) === 0;
}

export function hasVerifiedTopicHistory(state: HistoryState, topic: string, matchingSolves: string[]): boolean {
  const count = solvedByTopic(state)?.get(topic);
  if (count === undefined || count === 0) return false;
  const accepted = new Set(acceptedSlugs(state));
  return new Set(matchingSolves.filter((slug) => accepted.has(slug))).size === count;
}

export function parseSolveHistory(text: string, username: string): string[] {
  if (text.length > SOLVE_HISTORY_LIMIT) throw new Error('This history file is too large.');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Select the JSON file saved from the LeetCode solve history page.');
  }

  const history = data as {
    user_name?: unknown;
    num_solved?: unknown;
    stat_status_pairs?: { status?: unknown; stat?: { question__title_slug?: unknown } }[];
  } | null;
  if (!history || !Array.isArray(history.stat_status_pairs)) {
    throw new Error('This file is missing the LeetCode solve list. Save the full page as JSON.');
  }
  if (typeof history.user_name !== 'string' || !history.user_name.trim()) {
    throw new Error('Sign in on LeetCode before saving the history file.');
  }
  if (accountKey(history.user_name) !== accountKey(username)) {
    throw new Error('This history file belongs to a different LeetCode account.');
  }

  const slugs = new Set<string>();
  for (const row of history.stat_status_pairs) {
    if (row?.status !== 'ac') continue;
    const slug = row.stat?.question__title_slug;
    if (typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) slugs.add(slug);
  }
  if (history.num_solved !== slugs.size || history.stat_status_pairs.length === 0) {
    throw new Error('The saved file has an incomplete solve list. Open LeetCode and save a fresh copy.');
  }
  return [...slugs];
}
