// No game storage, session, page addresses, referrers or player fields enter this frame.
const origin = 'https://game.fillinmyblank.com';
function start(event) {
  if (
    window.parent === window ||
    window.origin !== 'null' ||
    event.source !== window.parent ||
    event.origin !== origin ||
    location.href !== origin + '/usage.html'
  )
    return;
  const { stream, client } = event.data ?? {};
  if (
    typeof stream !== 'string' ||
    !/^G-[A-Z0-9]{10}$/.test(stream) ||
    typeof client !== 'string' ||
    !/^[a-f0-9]{32}$/.test(client)
  )
    return;
  window.removeEventListener('message', start);
  window.dataLayer = [];
  function tag() {
    window.dataLayer.push(arguments);
  }
  tag('consent', 'default', {
    analytics_storage: 'granted',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
  });
  tag('js', new Date());
  tag('config', stream, {
    client_id: client,
    client_storage: 'none',
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    page_location: origin + '/',
    page_referrer: '',
    page_title: 'Fill in my Blank',
  });
  tag('event', 'page_view', { send_to: stream });
  const script = document.createElement('script');
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + stream;
  script.referrerPolicy = 'no-referrer';
  script.crossOrigin = 'anonymous';
  document.head.appendChild(script);
}
window.addEventListener('message', start);
