import { request } from 'node:http';
import { connect } from 'node:http2';
import { connect as tls } from 'node:tls';
import type { Transport } from './provider.ts';

// Node fetch cannot negotiate the HTTP/2 connection required by APNs.
// When deployed, use the same restricted CONNECT proxy as the FCM sender.
export const directTransport: Transport = async (target, init) => {
  const url = new URL(target);
  if (
    init.method !== 'POST' ||
    init.redirect !== 'error' ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  )
    throw new Error('Invalid push destination');
  if (
    url.hostname === 'fcm.googleapis.com' &&
    /^\/v1\/projects\/[a-z0-9-]+\/messages:send$/.test(url.pathname)
  )
    return fetch(target, init);
  if (
    !['api.push.apple.com', 'api.sandbox.push.apple.com'].includes(url.hostname) ||
    !/^\/3\/device\/[a-f0-9]{32,256}$/.test(url.pathname)
  )
    throw new Error('Invalid Apple destination');
  const proxy = process.env.HTTPS_PROXY;
  const signal = init.signal ?? AbortSignal.timeout(5000);
  const socket = proxy ? await tunnel(proxy, url.hostname, signal) : undefined;
  const session = connect(
    url.origin,
    socket
      ? {
          createConnection: () => tls({ socket, servername: url.hostname, ALPNProtocols: ['h2'] }),
        }
      : {},
  );
  try {
    return await new Promise<Response>((resolve, reject) => {
      session.once('error', reject);
      const stream = session.request(
        {
          ':method': 'POST',
          ':path': url.pathname,
          ...Object.fromEntries(new Headers(init.headers)),
        },
        { signal },
      );
      let status = 0;
      let body = '';
      stream.on('response', (headers) => {
        status = Number(headers[':status']);
      });
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        body += chunk;
        if (body.length > 4096) stream.destroy(new Error('Oversized push response'));
      });
      stream.once('error', reject);
      stream.once('end', () => {
        if (status === 200 || (status >= 400 && status <= 599))
          resolve(new Response(body, { status }));
        else reject(new Error('Unexpected Apple response'));
      });
      stream.once('close', () => reject(new Error('Apple connection closed')));
      stream.end(String(init.body));
    });
  } finally {
    session.destroy();
  }
};

function tunnel(proxy: string, host: string, signal: AbortSignal) {
  return new Promise<import('node:stream').Duplex>((resolve, reject) => {
    const req = request(proxy, {
      method: 'CONNECT',
      path: host + ':443',
      headers: { host: host + ':443' },
      signal,
      agent: false,
    });
    req.once('error', reject);
    req.once('connect', (response, socket, head) => {
      if (response.statusCode !== 200 || head.length) {
        socket.destroy();
        reject(new Error('Push tunnel rejected'));
      } else resolve(socket);
    });
    req.end();
  });
}
