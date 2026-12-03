import { Platform } from 'react-native';
import { accountKey } from './solveHistory';

const CHANNEL = 'leetping:solve-sync:v1';
const LEETPING_ORIGIN = 'https://leetping.vercel.app';
const active = new Map<string, Promise<BrowserSolveResult>>();

export type BrowserSolveResult =
  | { status: 'synced'; username: string; slugs: string[] }
  | { status: 'unavailable' | 'signed-out' | 'wrong-account' | 'failed' };

export function supportsBrowserSolveSync(): boolean {
  return Platform.OS === 'web'
    && typeof window !== 'undefined'
    && window.location.origin === LEETPING_ORIGIN
    && /\b(?:Chrome|Edg)\//.test(navigator.userAgent)
    && !/Android|iPhone|iPad/.test(navigator.userAgent);
}

export function syncBrowserSolves(username: string): Promise<BrowserSolveResult> {
  if (!supportsBrowserSolveSync()) return Promise.resolve({ status: 'unavailable' });
  const key = accountKey(username);
  const pending = active.get(key);
  if (pending) return pending;

  const result = new Promise<BrowserSolveResult>((resolve) => {
    const origin = window.location.origin;
    const id = crypto.randomUUID();
    const finish = (value: BrowserSolveResult) => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      resolve(value);
    };
    const receive = (event: MessageEvent) => {
      const message = event.data;
      if (event.source !== window || event.origin !== origin || message?.channel !== CHANNEL || message.id !== id) return;
      if (message.type === 'ready') {
        clearTimeout(timer);
        timer = setTimeout(() => finish({ status: 'failed' }), 11000);
      } else if (message.type === 'result') {
        const data = message.result;
        if (data?.status === 'synced'
          && typeof data.username === 'string' && accountKey(data.username) === key
          && Array.isArray(data.slugs) && data.slugs.length <= 20000
          && data.slugs.every((slug: unknown) => typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))) {
          finish({ status: 'synced', username: data.username, slugs: [...new Set<string>(data.slugs)] });
        } else if (data?.status === 'signed-out' || data?.status === 'wrong-account' || data?.status === 'unavailable') {
          finish({ status: data.status });
        } else {
          finish({ status: 'failed' });
        }
      }
    };
    let timer = setTimeout(() => finish({ status: 'unavailable' }), 750);
    window.addEventListener('message', receive);
    window.postMessage({ channel: CHANNEL, type: 'request', id, username }, origin);
  }).catch((): BrowserSolveResult => ({ status: 'failed' })).finally(() => active.delete(key));
  active.set(key, result);
  return result;
}
