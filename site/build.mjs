import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = import.meta.dirname;
const origin = 'https://fillinmyblank.com';
const game = 'https://game.fillinmyblank.com';
const dist = join(root, 'dist');
const read = (name) => readFileSync(join(root, name), 'utf8');
function write(name, data) {
  const path = join(dist, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}
function asset(name, data) {
  const digest = createHash('sha256').update(data).digest('hex').slice(0, 16);
  const file = digest + '-' + name;
  write('assets/' + file, data);
  return file;
}

rmSync(dist, { recursive: true, force: true });
const font = asset(
  'alfa.ttf',
  readFileSync(
    join(
      root,
      '../node_modules/@expo-google-fonts/alfa-slab-one/400Regular/AlfaSlabOne_400Regular.ttf',
    ),
  ),
);
const css = asset('site.css', read('site.css').replace('{{font}}', font));
const demo = asset('demo.js', read('demo.js'));
write('AlfaSlabOne-OFL.txt', read('../docs/design/AlfaSlabOne-OFL.txt'));
for (const name of ['share.png', 'icon.png', 'touch.png'])
  write(name, readFileSync(join(root, name)));
write('_headers', read('_headers'));
write('app-ads.txt', read('../apps/game/public/app-ads.txt'));

// Keep the game’s disclosures in sync. This site cannot accept recovery codes.
const policy = read('../apps/game/public/privacy.html').match(/<h1>[\s\S]*?(?=<\/main>)/)?.[0];
const deletion = /<a class="action" href="\/\?delete=1">Delete my account<\/a>/;
const instruction =
  /\s+Or\s+use\s+the\s+link\s+above\s+in\s+the\s+web\s+tab\s+where\s+you\s+play\./;
if (!deletion.test(policy) || !instruction.test(policy)) {
  throw new Error('Review the updated game policy and its deletion flow for this static site.');
}
const privacy = policy
  .replace(/^ +/gm, '')
  .replace(deletion, `<a class="action" href="${game}/?delete=1">Delete my account</a>`)
  .replace(
    instruction,
    ' The link above opens the game. You may need your recovery code in a new tab.',
  )
  .replace(
    '</h1>',
    `</h1>
    <p>This website has no accounts, cookies or analytics. Demo picks stay in this page and disappear on reload. Hosting services process network requests to deliver the site.</p>
    <p>The following policy covers the game at ${new URL(game).hostname}.</p>`,
  );

const urls = [];
function page(path, title, description, content) {
  const home = path === '/';
  const missing = path === '/404.html';
  if (!missing) urls.push(origin + path);
  write(
    missing ? '404.html' : path + 'index.html',
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#63ebc1">
  <meta name="referrer" content="no-referrer">
  <title>${title}</title>
  <meta name="description" content="${description}">
  ${
    missing
      ? '<meta name="robots" content="noindex">'
      : `<link rel="canonical" href="${origin + path}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Fill in my Blank">
  <meta property="og:url" content="${origin + path}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:image" content="${origin}/share.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="A smiling crown waves beside Fill in my Blank. Play now. Laugh later.">
  <meta name="twitter:card" content="summary_large_image">`
  }
  <link rel="icon" href="/icon.png" sizes="32x32">
  <link rel="apple-touch-icon" href="/touch.png" sizes="180x180">
  <link rel="preload" href="/assets/${font}" as="font" type="font/ttf" crossorigin>
  <link rel="stylesheet" href="/assets/${css}">
  ${home ? `<script src="/assets/${demo}" defer></script>` : ''}
</head>
<body>
  <header><div class="wrap"><div>
    <a class="brand" aria-label="Fill in my Blank" href="/">FILL <i>in my</i> BLANK</a>
    ${
      home
        ? '<a class="play" href="#how">How to play <span aria-hidden="true">↓</span></a>'
        : `<a class="play" href="${game}/">Play now <span aria-hidden="true">→</span></a>`
    }
  </div></div></header>
  <main>${content.replaceAll('{{game}}', game)}</main>
  <footer><nav aria-label="Site">
    <a href="/">Fill in my Blank</a>
    <a href="/#how">How to play</a>
    <a href="${game}/profile">My account</a>
    <a href="/support/">Support</a>
    <a href="/privacy/">Privacy</a>
  </nav></footer>
</body>
</html>
`,
  );
}

page(
  '/',
  'Fill in my Blank · Play now. Laugh later.',
  'A fill-in-the-blank party game for friends on different schedules. Try a round here, then start a game with friends.',
  read('index.html').replace('{{crown}}', read('../docs/design/crown.svg')),
);
page(
  '/support/',
  'Game help · Fill in my Blank',
  'Get help with group invites, waiting for replies, guest profile recovery and privacy.',
  read('support.html'),
);
page(
  '/privacy/',
  'Privacy and account deletion · Fill in my Blank',
  'Learn what the game saves, what friends can see and how to delete a guest profile or practice game.',
  `<article>${privacy}</article>`,
);
page(
  '/404.html',
  'Page missing · Fill in my Blank',
  'Page missing.',
  '<article><h1>We drew a blank.</h1><p>We couldn’t find that page. <a href="/">Back to the demo</a></p></article>',
);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
write(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url><loc>${url}</loc></url>`).join('\n')}
</urlset>
`,
);
