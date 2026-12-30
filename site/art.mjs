// Optional refresh of the checked-in link preview and icons after a branding change.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const path = (file) => join(import.meta.dirname, file);
const png = readFileSync(path('../apps/game/assets/icon.png')).toString('base64');
const font = readFileSync(
  path('../node_modules/@expo-google-fonts/alfa-slab-one/400Regular/AlfaSlabOne_400Regular.ttf'),
).toString('base64');
const crown = readFileSync(path('../docs/design/crown.svg'), 'utf8');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.route('**/*', (route) => route.abort());
  await page.setContent(`<style>
    @font-face {font-family:Alfa; src:url(data:font/ttf;base64,${font})}
    body {margin:0; background:#63ebc1; color:#142736; font:98px/1.08 Alfa; letter-spacing:-.045em}
    main {display:flex; align-items:center; justify-content:center; gap:70px; height:100%}
    b {font:42px Alfa; letter-spacing:-.035em; display:block; margin-bottom:40px; transform:rotate(-3deg)}
    i {font:italic 900 34px Georgia,serif; color:#075c4c}
    svg {width:380px}
    span {position:relative}
    span::after {content:""; position:absolute; inset:99% 0 auto; height:18px; border-top:12px solid #ff775d; border-radius:50%; transform:rotate(-2deg)}
  </style><main><div><b>FILL <i>in my</i> BLANK</b>Play now.<br><span>Laugh later.</span></div>${crown}</main>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path('share.png') });
  for (const [file, size] of [
    ['icon.png', 32],
    ['touch.png', 180],
  ]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<body style="margin:0"><img width="${size}" height="${size}" src="data:image/png;base64,${png}">`,
    );
    await page.screenshot({ path: path(file) });
  }
} finally {
  await browser.close();
}
