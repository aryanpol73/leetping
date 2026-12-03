const leetPingOrigin = 'https://leetping.vercel.app';
const historyUrl = 'https://leetcode.com/api/problems/all/';
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function readHistory(username) {
  const response = await fetch(historyUrl, {
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  });
  if (response.status === 401) return { status: 'signed-out' };
  if (!response.ok) return { status: 'failed' };

  const history = await response.json();
  if (typeof history?.user_name !== 'string' || !history.user_name.trim()) return { status: 'signed-out' };
  if (history.user_name.trim().toLowerCase() !== username.trim().toLowerCase()) return { status: 'wrong-account' };
  if (!Array.isArray(history.stat_status_pairs) || !history.stat_status_pairs.length) return { status: 'failed' };

  const slugs = [...new Set(history.stat_status_pairs
    .filter((row) => row?.status === 'ac')
    .map((row) => row.stat?.question__title_slug)
    .filter((slug) => typeof slug === 'string' && slugPattern.test(slug)))];
  if (history.num_solved !== slugs.length) return { status: 'failed' };
  return { status: 'synced', username: history.user_name, slugs };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (sender.origin !== leetPingOrigin || sender.frameId !== 0 || request?.type !== 'leetping:solve-sync:v1'
    || typeof request.username !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(request.username)) return false;
  readHistory(request.username).then(sendResponse, () => sendResponse({ status: 'failed' }));
  return true;
});
