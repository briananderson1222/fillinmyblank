const fragment = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
if (/^[\w-]{43}\.(?:[\w-]{43}|cancel)$/.test(fragment)) {
  const channel = new BroadcastChannel('fimb-login-' + fragment.split('.')[0]);
  channel.postMessage(fragment);
  channel.close();
  window.close();
}
