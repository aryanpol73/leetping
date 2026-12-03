import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { practiceAlarm } from '../src/lib/alarmMessages';
import { addDays, dayKey } from '../src/lib/dates';
import { findAutoPlanProblems, knownSolved, pickAutoPlanProblems, rankTopicGaps, rememberSolved } from '../src/lib/planning';
import { canVerifyUnsolved, hasVerifiedTopicHistory, parseSolveHistory, rememberAccepted, solvedByTopic } from '../src/lib/solveHistory';
import { autoComplete, buildQueue, MAX_QUEUED, solvedToday } from '../src/lib/schedule';
import type { AppState, PlanItem, Profile } from '../src/lib/types';

// Monday 2026-11-23, 10:00 local
const NOW = new Date(2026, 10, 23, 10, 0, 0);
const ALL = [0, 1, 2, 3, 4, 5, 6];

const base = (over: Partial<AppState> = {}): AppState => ({
  plan: [],
  contests: [],
  reminders: [],
  alarmMode: true,
  contestAlarms: true,
  fallbackApi: '',
  ...over,
});

const item = (over: Partial<PlanItem>): PlanItem => ({
  id: 'x',
  slug: 'two-sum',
  frontendId: '1',
  title: 'Two Sum',
  difficulty: 'Easy',
  date: dayKey(NOW),
  status: 'todo',
  addedAt: NOW.getTime() - 3600_000,
  ...over,
});

const profileWith = (recentTs: number[]): Profile => ({
  username: 'u',
  solved: { all: 0, easy: 0, medium: 0, hard: 0 },
  totals: { all: 0, easy: 0, medium: 0, hard: 0 },
  streak: 12,
  totalActiveDays: 0,
  recent: recentTs.map((t, i) => ({ id: String(i), title: 'Two Sum', slug: 'two-sum', timestamp: t })),
  calendar: {},
  badges: [],
  languages: [],
  skills: [],
  fetchedAt: 0,
});

test('daily reminder skips times already passed today and repeats for 14 days', () => {
  const q = buildQueue(base({ reminders: [{ id: 'm', label: 'Morning', hour: 9, minute: 0, days: ALL, enabled: true, kind: 'nudge' }] }), NOW);
  assert.equal(q.length, 13); // today 9:00 already passed
  assert.equal(q[0].at.getDate(), 24);
  assert.equal(q[0].at.getHours(), 9);
});

test('weekday-only reminder ignores weekends', () => {
  const q = buildQueue(base({ reminders: [{ id: 'w', label: 'W', hour: 20, minute: 0, days: [1, 2, 3, 4, 5], enabled: true, kind: 'nudge' }] }), NOW);
  assert.ok(q.every((a) => a.at.getDay() >= 1 && a.at.getDay() <= 5));
  assert.equal(q.length, 10);
});

test('disabled reminders produce nothing', () => {
  const q = buildQueue(base({ reminders: [{ id: 'd', label: 'D', hour: 20, minute: 0, days: ALL, enabled: false, kind: 'nudge' }] }), NOW);
  assert.equal(q.length, 0);
});

test('reminder body names the planned problem for that day, and overdue items roll into today', () => {
  const state = base({
    reminders: [{ id: 'e', label: 'Evening', hour: 20, minute: 0, days: ALL, enabled: true, kind: 'nudge' }],
    plan: [item({ id: 'a', date: '2026-11-22', slug: 'lru-cache', frontendId: '146', title: 'LRU Cache', difficulty: 'Medium' })],
  });
  const q = buildQueue(state, NOW);
  assert.match(q[0].body, /#146 LRU Cache/);
  assert.equal(q[0].data.slug, 'lru-cache');
  assert.doesNotMatch(q[1].body, /LRU Cache/); // tomorrow: not planned
});

test('streak saver is skipped today once something was solved today, but kept for later days', () => {
  const reminders = [{ id: 's', label: 'Streak', hour: 21, minute: 30, days: ALL, enabled: true, kind: 'streak' as const }];
  const solvedTs = Math.floor(new Date(2026, 10, 23, 8, 0).getTime() / 1000);
  const withSolve = buildQueue(base({ reminders, profile: profileWith([solvedTs]) }), NOW);
  const without = buildQueue(base({ reminders, profile: profileWith([]) }), NOW);
  assert.equal(without[0].at.getDate(), 23);
  assert.equal(withSolve[0].at.getDate(), 24);
  assert.equal(withSolve.length, without.length - 1);
  assert.match(without[0].title, /12 days/);
});

test('per-problem alarm fires at its time, only while still todo', () => {
  const q = buildQueue(base({ plan: [item({ time: '18:45', note: 'use hashmap' })] }), NOW);
  assert.equal(q.length, 1);
  assert.equal(q[0].at.getHours(), 18);
  assert.equal(q[0].at.getMinutes(), 45);
  assert.match(q[0].body, /use hashmap/);
  assert.equal(buildQueue(base({ plan: [item({ time: '18:45', status: 'done' })] }), NOW).length, 0);
});

test('contest alarm rings 30 minutes before start, and can be turned off', () => {
  const start = Math.floor(new Date(2026, 10, 29, 8, 0).getTime() / 1000);
  const contests = [{ title: 'Weekly Contest 530', slug: 'weekly-contest-530', startTime: start, duration: 5400 }];
  const q = buildQueue(base({ contests }), NOW);
  assert.equal(q.length, 1);
  assert.equal(q[0].at.getTime(), start * 1000 - 30 * 60_000);
  assert.equal(q[0].data.url, 'https://leetcode.com/contest/weekly-contest-530/');
  assert.equal(buildQueue(base({ contests, contestAlarms: false }), NOW).length, 0);
});

test('queue is sorted and capped under the iOS 64 pending-notification limit', () => {
  const reminders = Array.from({ length: 6 }, (_, i) => ({ id: String(i), label: 'R', hour: 11 + i, minute: 0, days: ALL, enabled: true, kind: 'nudge' as const }));
  const q = buildQueue(base({ reminders }), NOW);
  assert.equal(q.length, MAX_QUEUED);
  for (let i = 1; i < q.length; i++) assert.ok(q[i].at >= q[i - 1].at);
});

test('autoComplete ticks off a planned problem accepted after it was planned', () => {
  const p = item({});
  const after = Math.floor((p.addedAt + 60_000) / 1000);
  const before = Math.floor((p.addedAt - 86_400_000) / 1000);
  assert.equal(autoComplete([p], [{ slug: 'two-sum', timestamp: after }])[0].status, 'done');
  assert.equal(autoComplete([p], [{ slug: 'two-sum', timestamp: before }])[0].status, 'todo');
  assert.equal(autoComplete([p], [{ slug: 'add-two-numbers', timestamp: after }])[0].status, 'todo');
});

test('solvedToday uses the local calendar day', () => {
  const yesterday = Math.floor(new Date(2026, 10, 22, 23, 0).getTime() / 1000);
  assert.equal(solvedToday({ profile: profileWith([yesterday]) }, NOW), false);
  assert.equal(solvedToday({ profile: undefined }, NOW), false);
});

test('practice alarm copy rotates through five messages for each activity level', () => {
  const first = profileWith([]);
  const returning = { ...first, solved: { ...first.solved, all: 1 } };
  const yesterday = addDays(NOW, -1);
  const regular = profileWith([yesterday.getTime() / 1000]);
  const allHeadlines = new Set<string>();
  for (const profile of [first, returning, regular]) {
    const headlines = Array.from({ length: 5 }, (_, i) =>
      practiceAlarm({ profile }, addDays(NOW, i), 'evening', undefined, NOW).headline,
    );
    assert.equal(new Set(headlines).size, 5);
    const today = practiceAlarm({ profile }, NOW, 'evening', undefined, NOW);
    assert.equal(today.headline, headlines[0]);
    assert.equal(today.streak, profile === regular ? regular.streak : undefined);
    headlines.forEach((headline) => allHeadlines.add(headline));
  }
  assert.equal(allHeadlines.size, 15);
});

test('a practice alarm uses the problem list when only the LeetCode daily is available', () => {
  const reminders = [{ id: 's', label: 'Streak', hour: 21, minute: 30, days: ALL, enabled: true, kind: 'streak' as const }];
  const [alarm] = buildQueue(base({ reminders, daily: { date: dayKey(NOW), problem: item({}) } }), NOW);
  assert.equal(alarm.data.slug, null);
  assert.equal(alarm.data.url, 'https://leetcode.com/problemset/');
  assert.equal(alarm.practice?.problem, undefined);
  assert.ok(alarm.practice?.headline);
});

test('a per-problem practice alarm carries the exact question and note', () => {
  const plan = item({ time: '18:45', note: 'Try a hash map' });
  const [alarm] = buildQueue(base({ plan: [plan] }), NOW);
  assert.equal(alarm.practice?.problem?.slug, plan.slug);
  assert.equal(alarm.practice?.note, plan.note);
});

test('remembered solves survive later syncs and are scoped to the connected account', () => {
  const profile = profileWith([NOW.getTime() / 1000]);
  const first = base({ username: 'U', profile });
  const solvedQuestions = rememberSolved(first, ['lru-cache']);
  const later = { username: 'u', profile: profileWith([]), solvedQuestions };
  assert.deepEqual([...knownSolved(later)].sort(), ['lru-cache', 'two-sum']);
  assert.deepEqual([...knownSolved({ ...later, username: 'other' })], []);
});

test('auto-plan looks beyond solved questions and picks distinct free problems in acceptance order', async () => {
  const state = base({ plan: [item({ slug: 'in-plan' })], solvedQuestions: { local: ['two-sum', 'lru-cache'] } });
  const pages = [
    [item({ slug: 'two-sum' }), item({ slug: 'lru-cache' }), item({ slug: 'in-plan' })],
    [item({ slug: 'paid', paidOnly: true }), item({ slug: 'fresh-a', acRate: 60 }), item({ slug: 'fresh-b', acRate: 80 })],
  ];
  const offsets: number[] = [];
  const options = { tags: ['array'], difficulty: 'Easy' as const };
  const candidates = await findAutoPlanProblems(async (filters) => {
    assert.deepEqual(filters.tags, options.tags);
    assert.equal(filters.difficulty, 'Easy');
    offsets.push(filters.skip!);
    return { total: 6, problems: pages[filters.skip! / 3] };
  }, options, 2, () => state);
  assert.deepEqual(offsets, [0, 3]);
  assert.deepEqual(pickAutoPlanProblems([...candidates, ...candidates], state, 3).map((p) => p.slug), ['fresh-b', 'fresh-a']);
});

test('older imported solves are excluded, and a short public history cannot verify a practiced topic', () => {
  const profile = {
    ...profileWith([NOW.getTime() / 1000]),
    acceptedProblemCount: 2,
    topicCountsAvailable: true,
    skills: [{ tag: 'Array', slug: 'array', solved: 2, level: 'fundamental' as const }],
  };
  const partial = base({ username: 'u', profile, solvedQuestions: { 'leetcode:u': ['lru-cache'] } });
  assert.equal(canVerifyUnsolved(partial, 'array'), false);
  assert.equal(canVerifyUnsolved(partial, 'graph'), true);
  assert.equal(canVerifyUnsolved({ ...partial, profile: { ...profile, topicCountsAvailable: false } }, 'graph'), false);

  const full = { ...partial, solvedQuestions: undefined, acceptedQuestions: rememberAccepted(partial, ['lru-cache']) };
  assert.equal(canVerifyUnsolved(full, 'array'), true);
  const suggestions = pickAutoPlanProblems([item({ slug: 'lru-cache' }), item({ slug: 'new-problem' })], full, 2);
  assert.deepEqual(suggestions.map((problem) => problem.slug), ['new-problem']);
  assert.equal(canVerifyUnsolved({ ...full, profile: { ...profile, acceptedProblemCount: 3 } }, 'array'), false);
});

test('history import checks account ownership, accepted status, and completeness', () => {
  const entries = [
    { status: 'ac', stat: { question__title_slug: 'two-sum' } },
    { status: 'ac', stat: { question__title_slug: 'lru-cache' } },
    { status: 'notac', stat: { question__title_slug: 'group-anagrams' } },
  ];
  const history = { user_name: 'U', num_solved: 2, stat_status_pairs: entries };
  assert.deepEqual(parseSolveHistory(JSON.stringify(history), 'u'), ['two-sum', 'lru-cache']);
  assert.throws(() => parseSolveHistory(JSON.stringify(history), 'someone-else'), /different LeetCode account/);
  assert.throws(() => parseSolveHistory(JSON.stringify({ ...history, num_solved: 4 }), 'u'), /incomplete solve list/);
});

test('topic stars are specific to each connected account and prioritize untouched subjects', () => {
  const topics = [{ slug: 'array' }, { slug: 'graph' }, { slug: 'stack' }];
  const forUser = (username: string, slug: string) => base({
    username,
    profile: {
      ...profileWith([]),
      username,
      topicCountsAvailable: true,
      acceptedProblemCount: 8,
      skills: [{ slug, tag: slug, level: 'fundamental', solved: 8 }],
    },
  });
  assert.deepEqual(rankTopicGaps(topics, solvedByTopic(forUser('amy', 'array')), 2), [topics[1], topics[2]]);
  assert.deepEqual(rankTopicGaps(topics, solvedByTopic(forUser('ron', 'graph')), 2), [topics[0], topics[2]]);
  assert.deepEqual(rankTopicGaps(topics, solvedByTopic(base())), []);
});

test('auto-plan excludes candidates in the wrong topic or difficulty', async () => {
  const result = await findAutoPlanProblems(async () => ({
    total: 3,
    problems: [
      item({ slug: 'wrong-difficulty', difficulty: 'Hard', tagSlugs: ['array'] }),
      item({ slug: 'wrong-topic', tagSlugs: ['graph'] }),
      item({ slug: 'matches', tagSlugs: ['array'] }),
    ],
  }), { difficulty: 'Easy', tags: ['array'] }, 3, base);
  assert.deepEqual(result.map(({ slug }) => slug), ['matches']);
});

test('browser sync reads the signed-in account and returns only confirmed problem slugs', async () => {
  type Sender = { origin: string; frameId: number };
  type WorkerListener = (request: { type: string; username: string }, sender: Sender, reply: (response: unknown) => void) => boolean;
  let listener!: WorkerListener;
  let requests = 0;
  const history = {
    user_name: 'user',
    num_solved: 1,
    stat_status_pairs: [
      { status: 'ac', stat: { question__title_slug: 'two-sum' }, anotherField: 'ignored' },
      { status: 'notac', stat: { question__title_slug: 'lru-cache' } },
    ],
  };
  runInNewContext(readFileSync('browser-extension/sync.js', 'utf8'), {
    chrome: { runtime: { onMessage: { addListener: (handler: WorkerListener) => { listener = handler; } } } },
    AbortSignal,
    fetch: async (url: string, options: RequestInit) => {
      assert.equal(url, 'https://leetcode.com/api/problems/all/');
      assert.equal(options.credentials, 'include');
      assert.equal(options.redirect, 'error');
      requests++;
      return { ok: true, json: async () => history };
    },
  });
  const message = { type: 'leetping:solve-sync:v1', username: 'user' };
  const sender = { origin: 'https://leetping.vercel.app', frameId: 0 };
  assert.equal(listener(message, { ...sender, origin: 'https://other.example' }, () => {}), false);
  assert.equal(listener(message, { ...sender, frameId: 1 }, () => {}), false);
  assert.equal(requests, 0);
  const read = (username: string) => new Promise<unknown>((resolve) => {
    assert.equal(listener({ ...message, username }, sender, (data) => resolve(JSON.parse(JSON.stringify(data)))), true);
  });
  assert.deepEqual(await read('USER'), { status: 'synced', username: 'user', slugs: ['two-sum'] });
  assert.deepEqual(await read('another'), { status: 'wrong-account' });
  history.num_solved = 2;
  assert.deepEqual(await read('user'), { status: 'failed' });
});

test('a practiced topic can be verified while unrelated older history is missing', () => {
  const state = base({
    username: 'u',
    profile: {
      ...profileWith([]),
      acceptedProblemCount: 12,
      topicCountsAvailable: true,
      skills: [{ tag: 'Array', slug: 'array', solved: 2, level: 'fundamental' }],
    },
    acceptedQuestions: { 'leetcode:u': ['two-sum', 'three-sum', 'lru-cache'] },
  });
  assert.equal(canVerifyUnsolved(state, 'array'), false);
  assert.equal(hasVerifiedTopicHistory(state, 'array', ['two-sum', 'three-sum']), true);
  assert.equal(hasVerifiedTopicHistory(state, 'array', ['two-sum', 'two-sum']), false);
  assert.equal(hasVerifiedTopicHistory(state, 'array', ['two-sum', 'unknown']), false);
  assert.deepEqual(pickAutoPlanProblems([item({ slug: 'two-sum' }), item({ slug: 'new-array-problem' })], state, 2).map((p) => p.slug), ['new-array-problem']);
});

test('the web service worker saves Accepted slugs during periodic checks and keeps the data on this device', async () => {
  type WorkerEvent = { tag?: string; waitUntil: (result: Promise<unknown>) => void };
  const handlers = new Map<string, (event: WorkerEvent) => void>();
  const entries = new Map([
    ['/local-solve-sync/account', new Response('u')],
    ['/local-solve-sync/history/u', new Response(JSON.stringify({ slugs: ['old-solve'], updatedAt: 0 }))],
  ]);
  let fetches = 0;
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    AbortSignal,
    Response,
    self: { addEventListener: (name: string, handler: (event: WorkerEvent) => void) => handlers.set(name, handler) },
    caches: { open: async (name: string) => {
      assert.equal(name, 'leetping-solves-v1');
      return {
        match: async (key: string) => entries.get(key)?.clone(),
        put: async (key: string, value: Response) => { entries.set(key, value.clone()); },
      };
    } },
    fetch: async (url: string, request: RequestInit) => {
      assert.equal(url, '/api/leetcode');
      assert.equal(JSON.parse(String(request.body)).variables.username, 'u');
      fetches++;
      return { ok: true, json: async () => ({ data: { matchedUser: { username: 'U' }, recentAcSubmissionList: [{ titleSlug: 'two-sum' }] } }) };
    },
  });
  const run = () => new Promise((resolve, reject) => handlers.get('periodicsync')!({
    tag: 'leetping-recent-solves',
    waitUntil: (result) => { result.then(resolve, reject); },
  }));
  await run();
  assert.deepEqual((await entries.get('/local-solve-sync/history/u')?.clone().json()).slugs, ['old-solve', 'two-sum']);
  await run();
  assert.equal(fetches, 1);
});
