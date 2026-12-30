import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import appConfig from '../../apps/game/app.config.js';

test('release push configuration is isolated by platform, project and app', (t) => {
  const { expo: config } = JSON.parse(readFileSync('apps/game/app.json', 'utf8'));
  const original = process.env;
  process.env = { ...original, FIMB_BUILD_PLATFORM: 'android' };
  const dir = mkdtempSync(join(tmpdir(), 'game-client-'));
  t.after(() => {
    process.env = original;
    rmSync(dir, { recursive: true, force: true });
  });
  delete process.env.EXPO_PUBLIC_PUSH_PROJECT_ID;
  delete process.env.FIMB_GOOGLE_SERVICES_FILE;
  const read = () => appConfig({ config });
  assert.equal(read().android.googleServicesFile, undefined);
  process.env.EXPO_PUBLIC_PUSH_PROJECT_ID = 'other';
  assert.throws(read, /UUID/);
  process.env.EXPO_PUBLIC_PUSH_PROJECT_ID = '00000000-0000-4000-b000-000000000001';
  assert.throws(read, /absolute/);
  const file = join(dir, 'client.json');
  process.env.FIMB_GOOGLE_SERVICES_FILE = file;
  process.env.FIMB_FIREBASE_PROJECT_ID = 'game-test';
  const client = {
    client_info: {
      android_client_info: { package_name: config.android.package },
      mobilesdk_app_id: 'example',
    },
    api_key: [{ current_key: 'fixture' }],
  };
  const valid = { project_info: { project_id: 'game-test' }, client: [client] };
  for (const bad of [
    { ...valid, type: 'service_account' },
    { ...valid, client: [client, client] },
    { ...valid, client: [{}] },
    { ...valid, project_info: { project_id: 'other' } },
  ]) {
    writeFileSync(file, JSON.stringify(bad));
    assert.throws(read, /dedicated/);
  }
  writeFileSync(file, JSON.stringify(valid));
  assert.equal(read().android.googleServicesFile, file);
  delete process.env.EXPO_PUBLIC_PUSH_PROJECT_ID;
  assert.throws(read, /push project/);
  delete process.env.FIMB_GOOGLE_SERVICES_FILE;
  process.env.FIMB_BUILD_PLATFORM = 'ios';
  const options = read().plugins.find((p) => p[0] === 'expo-notifications')[1];
  assert.deepEqual(options, { defaultChannel: 'activity', mode: 'production' });
});
