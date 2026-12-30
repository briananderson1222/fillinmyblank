import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { prepare } from '../scripts/editorial/catalog.ts';
import { slots } from '../packages/engine/src/evergreen.ts';
import draft from './editorial/big-top.json' with { type: 'json' };

const script = 'scripts/editorial/catalog.ts';
const run = (cwd: string, args: string[], body?: unknown) =>
  JSON.parse(
    execFileSync(process.execPath, [script, ...args], {
      cwd,
      input: JSON.stringify(body),
      encoding: 'utf8',
      stdio: 'pipe',
      maxBuffer: 4 * 1024 * 1024,
    }),
  );
const listed = run(process.cwd(), ['list']);
const base = { schema: 'fimb-catalog/v1', revision: listed.revision, changes: [], newPacks: [] };
const starter = slots[0];
const add = {
  op: 'add',
  pack: 'starter',
  field: 'answers',
  index: null,
  before: null,
  after: 'a polite little fog machine',
};
const edit = {
  op: 'edit',
  pack: 'starter',
  field: 'prompts',
  index: 0,
  before: starter.prompts[0],
  after: 'We blew the honeymoon budget on ____.',
};

test('catalog input is strict and protects Daily, rights, history and copy quality', () => {
  assert.equal(listed.daily.length, 365);
  assert.equal(listed.packs.length, 17);
  assert.deepEqual(listed.packs[0], { ...starter, restricted: false });
  const proposal = { ...base, changes: [edit] };
  assert.throws(() => prepare({ ...proposal, revision: '0'.repeat(64) }), /Stale/);
  assert.throws(() => prepare({ ...proposal, path: 'other.json' }), /Invalid catalog/);
  for (const change of [
    { ...add, pack: '../camp' },
    { ...add, pack: 'missing' },
    { ...add, restricted: false },
    { ...add, field: 'name' },
    { ...add, index: 0 },
    { ...add, after: 'a tragedy' },
    { ...add, after: 'THE PERFECTLY TIMED SNEEZE' },
    { ...add, after: 'a cloud.' },
    { ...edit, after: 'Here is my ____.' },
    { ...edit, after: 'No blank' },
    { ...edit, index: -1 },
    { ...edit, before: 'changed' },
    { ...edit, index: 50000 },
    { ...edit, after: edit.before },
    { ...edit, op: 'retire' },
    { ...edit, after: null },
  ])
    assert.throws(() => prepare({ ...base, changes: [change] }));
  assert.throws(() => prepare({ ...base, changes: [edit, edit] }), /retired/);
  for (const [field, index] of [
    ['prompts', 8],
    ['answers', 16],
  ] as const)
    assert.throws(
      () =>
        prepare({
          ...base,
          changes: [
            { ...edit, field, index, before: starter[field][index], op: 'retire', after: null },
          ],
        }),
      /daily-v1-365/,
    );
  for (const pack of [
    { ...draft, id: 'snow-day' },
    { ...draft, name: 'House mix' },
    { ...draft, restricted: true },
    { ...draft, answers: draft.answers.slice(1) },
  ])
    assert.throws(() => prepare({ ...base, newPacks: [pack] }));
});

test('full theme preview is a draft with ten samples per card, outside every released pool', () => {
  const { summary, samples } = prepare({ ...base, newPacks: [draft] });
  assert.equal(summary.pairings, 61 * 4246 + 246 * 1000);
  assert.equal(samples.length, 307);
  assert.ok(samples.every((c) => new Set(c.sentences).size === 10));
  assert.ok(!slots.some((p) => p.id === draft.id));
});

// Copy the actual workspace sources and resolve both packages inside the fixture.
// No CLI option can redirect an apply to a caller-selected path.
test('operator apply is local, exact, append-only and replayable with stable IDs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fimb-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'node_modules/@fimb'), { recursive: true });
  symlinkSync(realpathSync('node_modules/zod'), join(dir, 'node_modules/zod'), 'dir');
  for (const name of ['engine', 'contracts']) {
    const path = join(dir, 'packages', name);
    cpSync(`packages/${name}/src`, join(path, 'src'), { recursive: true });
    cpSync(`packages/${name}/package.json`, join(path, 'package.json'));
    symlinkSync(path, join(dir, 'node_modules/@fimb', name), 'dir');
  }
  for (const path of [script, 'scripts/editorial/quality.ts', 'apps/api/src/daily/releases.json'])
    cpSync(path, join(dir, path));
  const cli = (args: string[], body?: unknown) => run(dir, args, body);
  assert.deepEqual(cli(['list']), listed);
  const source = join(dir, 'packages/engine/src/packs/updates.json');
  const paid = slots.find((p) => p.id === 'detour');
  assert.ok(paid);
  const retire = { ...add, op: 'retire', index: 0, before: starter.answers[0], after: null };
  const extra = { ...add, pack: paid.id, after: 'a toll booth for bicycles' };
  const proposal = { ...base, changes: [add, edit, retire, extra] };
  const report = cli(['validate'], proposal);
  const preview = cli(['preview'], proposal);
  assert.equal(report.digest, undefined);
  assert.equal(report.mappingDigest, preview.mappingDigest);
  assert.equal(preview.samples.length, 3);
  assert.equal(preview.dailyUnchanged, 365);
  const apply = ['apply', preview.digest];
  const outside = join(dir, 'outside.json');
  writeFileSync(outside, '[]');
  rmSync(source);
  symlinkSync(outside, source);
  assert.throws(() => cli(apply, proposal), /linked catalog/);
  assert.equal(readFileSync(outside, 'utf8'), '[]');
  rmSync(source);
  writeFileSync(source, '[]');
  assert.throws(() => cli(['apply'], proposal));
  assert.throws(() => cli([...apply, 'output.json'], proposal));
  assert.throws(() => cli(apply, { ...base, changes: [add] }), /digest mismatch/);
  writeFileSync(`${source}.lock`, 'busy');
  assert.throws(() => cli(apply, proposal));
  rmSync(`${source}.lock`);
  assert.deepEqual(JSON.parse(readFileSync(source, 'utf8')), []);
  assert.equal(cli(apply, proposal).applied, true);
  assert.throws(() => cli(apply, proposal), /Stale/);
  const next = cli(['list']);
  assert.notEqual(next.revision, listed.revision);
  assert.deepEqual(next.daily, listed.daily);
  const [first] = next.packs;
  assert.deepEqual(first.prompts, [null, ...starter.prompts.slice(1), edit.after]);
  assert.deepEqual(first.answers, [null, ...starter.answers.slice(1), add.after]);
  const inspect = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import {selectPacks} from '@fimb/engine';
    import {audit,reviewCards} from './scripts/editorial/quality.ts';
    console.log(JSON.stringify([audit(),selectPacks().answers,selectPacks(['detour']).answers,reviewCards('starter').map(c=>c.id)]));
  `,
    ],
    { cwd: dir, encoding: 'utf8' },
  );
  const [summary, free, granted, ids] = JSON.parse(inspect);
  assert.equal(summary.distinct, 5001);
  assert.ok(!free.includes(extra.after) && granted.includes(extra.after));
  assert.ok(!free.includes(retire.before) && free.includes(add.after));
  assert.ok(
    !ids.includes('starter-a1') && ids.includes('starter-a2') && ids.includes('starter-p25'),
  );
  assert.throws(
    () =>
      cli(['validate'], {
        ...base,
        revision: next.revision,
        changes: [{ ...add, after: retire.before }],
      }),
    /reserved/,
  );
  const full = { ...base, revision: next.revision, newPacks: [draft] };
  const checked = cli(['preview'], full);
  cli(['apply', checked.digest], full);
  const final = cli(['list']);
  assert.deepEqual(final.daily, listed.daily);
  assert.deepEqual(final.packs.at(-1), { ...draft, restricted: false });
  assert.deepEqual(JSON.parse(readFileSync(source, 'utf8')), [proposal, full]);
});
