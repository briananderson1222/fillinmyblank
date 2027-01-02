import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { chromium, expect } from '@playwright/test';

// Keep the synthetic session in an isolated export outside the app route tree.
test('activity and notification settings on a narrow screen', async (t) => {
  await mkdir('.local', { recursive: true });
  const cwd = await mkdtemp(resolve('.local/activity-ui-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const path of ['app.json', 'assets', 'src'])
    await cp(resolve('apps/game', path), resolve(cwd, path), { recursive: true });
  await writeFile(
    resolve(cwd, 'package.json'),
    JSON.stringify({ private: true, main: 'index.tsx' }),
  );
  await writeFile(
    resolve(cwd, 'src/activity/push.ts'),
    `
    export const supportsPush=()=>true;
    export const forgetPush=async()=>{};
    export const enablePush=async(_offer,_token,revision)=>{
      document.body.dataset.enabled=String(revision);
      return true;
    };
  `,
  );
  await writeFile(
    resolve(cwd, 'index.tsx'),
    `
    import {registerRootComponent} from 'expo';
    import {useLayoutEffect} from 'react';
    import {ScrollView} from 'react-native';
    import {SafeAreaProvider} from 'react-native-safe-area-context';
    import {ActivityScreen} from './src/activity/ActivityScreen';
    import {useLayout} from './src/home/navigation';
    let fail=true;
    let preferences={revision:0,turns:false,verdicts:false,reminders:false,digest:false,muted:false,quietStart:22,quietEnd:8,timeZone:'UTC'};
    async function request(path,token,data) {
      if(!data)return {preferences,push:location.search==='?mobile'?{registered:false}:undefined,recap:preferences.digest?{wins:2,reactions:1,challenges:0}:undefined,items:[{kind:'won',circleId:'group',occurredAt:Date.now()}]};
      if(fail){fail=false;throw new Error('stale revision')}
      preferences={...(path.endsWith('unsubscribe')?{...preferences,turns:false,verdicts:false,digest:false,reminders:false}:data),revision:preferences.revision+1};
      return preferences;
    }
    const layouts=[];
    function Inbox(){
      const {wide}=useLayout(false);
      useLayoutEffect(()=>{
        layouts.push(wide?'wide':'narrow');
        document.body.dataset.layouts=layouts.join(' ');
      });
      return <ScrollView><ActivityScreen token="fixture" playerId="fixture" request={request} onOpen={id=>document.title=id}/></ScrollView>;
    }
    export default function Fixture(){
      return <SafeAreaProvider><Inbox/></SafeAreaProvider>;
    }
    registerRootComponent(Fixture);`,
  );
  await promisify(execFile)(
    resolve('node_modules/.bin/expo'),
    ['export', '--platform', 'web', '--max-workers', '1'],
    {
      cwd,
      env: { ...process.env, EXPO_NO_TELEMETRY: '1', CI: '1' },
    },
  );
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 320, height: 660 },
    reducedMotion: 'reduce',
  });
  const dist = resolve(cwd, 'dist');
  await page.route('**/*', (r) => {
    const url = new URL(r.request().url());
    const path = resolve(dist, url.pathname.slice(1) || 'index.html');
    if (url.origin !== 'https://local.test' || !path.startsWith(dist + sep)) return r.abort();
    return r.fulfill({ path });
  });
  await page.goto('https://local.test/');
  await page.getByText('Open game →').click({ timeout: 5000 });
  await expect(page).toHaveTitle('group');
  // Count commits of the layout consumer, independent of browser speed.
  // Only crossing the column breakpoint should render the panel again.
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-layouts', 'narrow');
  await page.evaluate(() => visualViewport?.dispatchEvent(new Event('resize')));
  await page.setViewportSize({ width: 320, height: 480 });
  // Deliver the height change before Chrome can coalesce it with the next resize.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  await page.setViewportSize({ width: 650, height: 480 });
  await expect(body).toHaveAttribute('data-layouts', 'narrow wide');
  await page.setViewportSize({ width: 320, height: 660 });
  await expect(body).toHaveAttribute('data-layouts', 'narrow wide narrow');
  await page.getByText('Notification settings').click();
  await expect(page.getByText(/Push alerts aren’t available here yet/)).toBeVisible();
  const reminders = page.getByRole('switch', { name: 'Nudge me after 2 hours' });
  const turns = page.getByRole('switch', { name: 'New blanks to answer or judge' });
  const results = page.getByRole('switch', { name: 'Results for rounds I played' });
  await expect(turns).not.toBeChecked();
  await expect(results).not.toBeChecked();
  await turns.click();
  await page.getByText('Save settings').click();
  await expect(
    page.getByText('Couldn’t save your changes. Refresh to check your settings.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(turns).not.toBeChecked();
  await turns.click();
  await results.click();
  await reminders.click();
  await page.getByRole('switch', { name: /9 AM daily recap/ }).click();
  await page.getByLabel('From one hour later').click();
  await page.getByText('Save settings').click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page.getByText('Refresh').click();
  await expect(page.getByText('From 23:00')).toBeVisible();
  await expect(reminders).toBeChecked();
  await expect(turns).toBeChecked();
  await expect(results).toBeChecked();
  await page.getByText('Back to activity').click();
  await expect(page.getByText('Wins · 2')).toBeVisible();
  await page.getByText('Notification settings').click();
  await page.getByText('Unsubscribe from all').click();
  await expect(reminders).not.toBeChecked();
  await expect(turns).not.toBeChecked();
  await expect(results).not.toBeChecked();
  await page.getByText('Back to activity').click();
  await expect(page.getByText('Wins · 2')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(320);
  await page.goto('https://local.test/?mobile');
  await expect(page.getByText('Catch your next turn')).toBeVisible();
  await page.getByText('Notification settings').click();
  const combined = page.getByText('Save & enable on this device');
  await expect(combined).toHaveCount(0);
  await turns.click();
  const mute = page.getByRole('switch', { name: 'Mute all notifications' });
  await mute.click();
  await expect(combined).toHaveCount(0);
  await mute.click();
  await combined.click();
  await expect(page.getByText(/Couldn’t save your changes/)).toBeVisible();
  await expect(body).not.toHaveAttribute('data-enabled');
  await combined.click();
  await expect(body).toHaveAttribute('data-enabled', '1');
  await expect(combined).toHaveCount(0);
  await page.getByText('Back to activity').click();
  await expect(page.getByText('Alerts active on one device')).toBeVisible();
  await expect(page.getByText('Turns', { exact: true })).toBeVisible();
});
