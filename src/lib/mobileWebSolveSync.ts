import { Platform } from 'react-native';

const CACHE = 'leetping-solves-v1';
const TAG = 'leetping-recent-solves';
const ACCOUNT_PATH = '/local-solve-sync/account';
const historyPath = (username: string) => `/local-solve-sync/history/${encodeURIComponent(username.toLowerCase())}`;

interface PeriodicSync {
  getTags(): Promise<string[]>;
  register(tag: string, options: { minInterval: number }): Promise<void>;
  unregister(tag: string): Promise<void>;
}

const hasCache = () => Platform.OS === 'web' && typeof window !== 'undefined' && 'caches' in window;

export async function configureMobileWebSolveSync(username?: string): Promise<void> {
  if (!hasCache()) return;
  try {
    const cache = await caches.open(CACHE);
    if (username) await cache.put(ACCOUNT_PATH, new Response(username));
    else await cache.delete(ACCOUNT_PATH);

    if (!('serviceWorker' in navigator)) return;
    const found = await navigator.serviceWorker.getRegistration();
    if (username && !found) await navigator.serviceWorker.register('/sw.js');
    const registration = (username ? await navigator.serviceWorker.ready : found) as
      (ServiceWorkerRegistration & { periodicSync?: PeriodicSync }) | undefined;
    const periodic = registration?.periodicSync;
    if (!periodic) return;
    const scheduled = (await periodic.getTags()).includes(TAG);
    if (username && !scheduled) await periodic.register(TAG, { minInterval: 12 * 60 * 60 * 1000 });
    if (!username && scheduled) await periodic.unregister(TAG);
  } catch {
    // The browser can deny periodic sync. Foreground refresh and existing alarms still work.
  }
}

export async function cachedMobileWebSolves(username: string): Promise<string[]> {
  if (!hasCache()) return [];
  try {
    const result = await caches.match(historyPath(username), { cacheName: CACHE });
    const data: unknown = (await result?.json())?.slugs;
    return Array.isArray(data) ? data.filter((slug): slug is string => typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) : [];
  } catch {
    return [];
  }
}
