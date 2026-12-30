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
    resolve(cwd, 'index.tsx'),
    `
    import {registerRootComponent} from 'expo';
    import {ScrollView} from 'react-native';
    import {ActivityScreen} from './src/activity/ActivityScreen';
    let preferences={revision:0,reminders:false,digest:false,muted:false,quietStart:22,quietEnd:8,timeZone:'UTC'};
    async function request(path,token,data) {
      if(!data)return {preferences,items:[{kind:'won',circleId:'group',occurredAt:Date.now()}]};
      preferences={...(path.endsWith('unsubscribe')?{...preferences,digest:false,reminders:false}:data),revision:preferences.revision+1};
      return preferences;
    }
    export default function Fixture(){
      return <ScrollView><ActivityScreen token="fixture" playerId="fixture" request={request} onOpen={id=>document.title=id}/></ScrollView>;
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
  await page.getByText('Notification settings').click();
  const reminders = page.getByRole('switch', { name: 'Remind me after two hours' });
  await reminders.click();
  await page.getByLabel('From one hour later').click();
  await page.getByText('Save settings').click();
  await expect(page.getByText('Preferences saved.')).toBeVisible();
  await page.getByText('Refresh').click();
  await expect(page.getByText('From 23:00')).toBeVisible();
  await expect(reminders).toBeChecked();
  await page.getByText('Unsubscribe from all').click();
  await expect(reminders).not.toBeChecked();
  await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(320);
});
