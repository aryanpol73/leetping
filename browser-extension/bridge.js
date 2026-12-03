const channel = 'leetping:solve-sync:v1';

window.addEventListener('message', (event) => {
  const request = event.data;
  if (event.source !== window || event.origin !== location.origin || request?.channel !== channel
    || request.type !== 'request' || typeof request.id !== 'string' || typeof request.username !== 'string') return;

  const send = (type, result) => window.postMessage({ channel, type, id: request.id, result }, location.origin);
  send('ready');
  chrome.runtime.sendMessage({ type: channel, username: request.username }).then(
    (result) => send('result', result),
    () => send('result', { status: 'unavailable' }),
  );
});
