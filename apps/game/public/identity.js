const fragment = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
if (/^[\w-]{43}\.(?:[\w-]{43}|cancel)$/.test(fragment)) {
  const state = fragment.split('.')[0];
  if (sessionStorage.getItem('fimb.redirect.state') === state) {
    sessionStorage.setItem('fimb.return.v1', fragment);
    location.replace(sessionStorage.getItem('fimb.redirect.delete') === '1' ? '/?delete=1' : '/');
  } else {
    const channel = new BroadcastChannel('fimb-login-' + state);
    channel.postMessage(fragment);
    channel.close();
    window.close();
  }
}
