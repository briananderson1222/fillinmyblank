import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import configure from '../../apps/game/src/game-services/config.js';
import withGames from '../../apps/game/src/game-services/with-games.js';

const { expo } = JSON.parse(readFileSync('apps/game/app.json', 'utf8'));
const ids = {
  FIMB_PLAY_GAMES_APP_ID: '123456',
  FIMB_PLAY_GAMES_CLIENT_ID: 'synthetic.apps.googleusercontent.com',
};
test('gaming opt-ins do not change ordinary login and reject partial or unsafe settings', () => {
  assert.deepEqual(configure(expo, {}).ios, expo.ios);
  assert.deepEqual(configure(expo, ids).ios, expo.ios);
  const apple = configure(expo, { FIMB_GAME_CENTER: '1' });
  assert.equal(apple.ios.usesAppleSignIn, true);
  assert.equal(apple.ios.entitlements['com.apple.developer.game-center'], true);
  for (const bad of [
    { FIMB_GAME_CENTER: 'no' },
    { FIMB_PLAY_GAMES_APP_ID: '123' },
    { ...ids, FIMB_PLAY_GAMES_APP_ID: '0' },
    { ...ids, FIMB_PLAY_GAMES_CLIENT_ID: '<not-xml>' },
  ])
    assert.throws(() => configure(expo, bad));
});

test('Expo stages only the selected SDK and removes prior modules on opt-out', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fimb-native-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const platform of ['ios', 'android']) {
    const root = join(dir, platform);
    const moduleDir = join(root, 'fimb-modules/game-services');
    async function prebuild(env) {
      const config = configure(expo, env);
      const [, options] = config.plugins.at(-1);
      const plugin = withGames(config, options);
      await plugin.mods[platform].dangerous({
        modRequest: { projectRoot: resolve('apps/game'), platformProjectRoot: root },
      });
    }
    const ios = { FIMB_GAME_CENTER: '1' };
    await prebuild(platform === 'ios' ? ids : ios);
    assert.ok(!existsSync(moduleDir));
    await prebuild({ ...ids, ...ios, PLAY_GAMES_CLIENT_SECRET: 'never-bundled' });
    assert.ok(existsSync(join(moduleDir, 'expo-module.config.json')));
    assert.ok(!existsSync(join(moduleDir, platform === 'ios' ? 'android' : 'ios')));
    if (platform === 'android') {
      const xml = readFileSync(join(moduleDir, 'android/src/main/res/values/games.xml'), 'utf8');
      assert.match(xml, /123456/);
      assert.ok(xml.includes(ids.FIMB_PLAY_GAMES_CLIENT_ID));
      assert.ok(!xml.includes('never-bundled'));
      const manifest = readFileSync(
        join(moduleDir, 'android/src/main/AndroidManifest.xml'),
        'utf8',
      );
      assert.match(manifest, /PlayGamesInitProvider"\s+tools:node="remove"/);
      assert.match(manifest, /SUPPRESS_GAME_PROFILE_CREATION"\s+android:value="true"/);
    } else assert.ok(existsSync(join(moduleDir, 'ios/FimbGameCenter.podspec')));
    await prebuild({});
    assert.ok(!existsSync(moduleDir));
  }
});

test('Game Center lock applies with or without rewarded ads', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fimb-game-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'Podfile.lock');
  const base = readFileSync('scripts/mobile/Podfile.lock', 'utf8');
  const apply = (name, ...args) =>
    execFileSync('patch', ['-F', '0', ...args, 'Podfile.lock'], {
      cwd: dir,
      input: readFileSync(`scripts/mobile/${name}-pods.patch`),
    });
  for (const ads of [false, true]) {
    writeFileSync(file, base);
    if (ads) apply('rewarded');
    const before = readFileSync(file, 'utf8');
    assert.ok(!before.includes('FimbGameCenter'));
    apply('game-center');
    const after = readFileSync(file, 'utf8');
    assert.match(after, /FimbGameCenter \(from `fimb-modules\/game-services\/ios`\)/);
    assert.equal(after.includes('Google-Mobile-Ads-SDK'), ads);
    apply('game-center', '-R');
    assert.equal(readFileSync(file, 'utf8'), before);
  }
});

test('achievement IDs require their matching SDK and a unique, bounded catalog', () => {
  const ios = { FIMB_GAME_CENTER: '1', FIMB_BUILD_PLATFORM: 'ios' };
  const play = { ...ids, FIMB_BUILD_PLATFORM: 'android' };
  const build = (env, mapping) =>
    configure(expo, { ...env, FIMB_ACHIEVEMENTS: JSON.stringify(mapping) }).extra.achievements;
  assert.equal(configure(expo, ios).extra?.achievements, undefined);
  assert.deepEqual(build(ios, { debut: 'game.wordsmith' }), {
    provider: 'gameCenter',
    ids: { debut: 'game.wordsmith' },
  });
  assert.equal(build(play, { edition: 'CgExample123' }).provider, 'playGames');
  for (const mapping of [
    {},
    [],
    null,
    { wrong: 'bad' },
    { winner: 42 },
    { debut: 'one', host: 'one' },
    { debut: '<xml>' },
  ])
    assert.throws(() => build(ios, mapping));
  assert.throws(() => build(play, { edition: 'game.edition' }));
  assert.throws(() => build({ FIMB_BUILD_PLATFORM: 'ios' }, { edition: 'game.edition' }));
});

test('sync reports each configured achievement once per tap and only for the verified profile', async () => {
  const { syncAchievements } = await import('../../apps/game/src/game-services/achievements.ts');
  const catalog = { provider: 'gameCenter', ids: { debut: 'game.debut', host: 'game.host' } };
  const result = {
    provider: 'gameCenter',
    playerId: 'current',
    earned: ['debut', 'debut', 'favorite', 'game.host'],
  };
  const calls = [];
  const report = async (...args) => {
    calls.push(args);
    return true;
  };
  assert.equal(await syncAchievements(catalog, { ...result, earned: [] }, report), 0);
  await assert.rejects(syncAchievements(catalog, { ...result, provider: 'playGames' }, report));
  await assert.rejects(syncAchievements(catalog, { ...result, playerId: '' }, report));
  assert.deepEqual(calls, []);
  await assert.rejects(syncAchievements(catalog, result, async () => false));
  assert.equal(await syncAchievements(catalog, result, report), 1);
  assert.deepEqual(calls, [['current', ['game.debut']]]);
});
