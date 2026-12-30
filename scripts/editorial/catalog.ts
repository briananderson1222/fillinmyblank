import { createHash } from 'node:crypto';
import {
  closeSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cardKey, packCatalog, safeLabel } from '@fimb/engine';
import { catalogProposal } from '../../packages/contracts/src/catalog.ts';
import { catalogSlots, slots } from '../../packages/engine/src/evergreen.ts';
import updates from '../../packages/engine/src/packs/updates.json' with { type: 'json' };
import releases from '../../apps/api/src/daily/releases.json' with { type: 'json' };
import { activeCards, audit, checkLines, edition, reviewCards, wordingKey } from './quality.ts';

const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const daily = edition().map(({ id, prompt, answers }) => ({ id, prompt, answers }));
const packs = slots.map((pack, i) => ({ ...pack, restricted: packCatalog[i].restricted }));
const revision = hash({ packs, daily, updates, releases });
const history = catalogProposal.array().parse(updates);
const target = fileURLToPath(
  new URL('../../packages/engine/src/packs/updates.json', import.meta.url),
);

export function prepare(input: unknown) {
  const parsed = catalogProposal.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `Invalid catalog proposal at ${issue.path.join('.') || 'root'} (${issue.code})`,
    );
  }
  const proposal = parsed.data;
  if (proposal.revision !== revision) throw new Error('Stale revision. List the catalog again.');
  for (const { pack, field, index, before, after } of proposal.changes) {
    const source = packs.find((p) => p.id === pack);
    if (!source) throw new Error('Unknown pack');
    if (index === null) continue;
    if (source[field][index] !== before) throw new Error('Slot is missing, retired or changed');
    if (before === after) throw new Error('No change');
    const locked = daily.find((d) => d.prompt === before || d.answers.includes(before));
    if (locked) throw new Error(`Slot pinned by ${locked.id}. Create a new card instead.`);
  }
  for (const { id, name } of proposal.newPacks) {
    checkLines({ prompts: [], answers: [name] });
    checkLines({ prompts: [], answers: [id] });
    if (packs.some((p) => cardKey(p.name) === cardKey(name) || cardKey(p.id) === cardKey(id)))
      throw new Error('Unsafe or duplicate pack name or ID');
  }
  const next = catalogSlots([...history, proposal]);
  if (next.some((p) => !p.prompts.some(Boolean) || !p.answers.some(Boolean)))
    throw new Error('Keep prompts and answers in each pack');
  audit();
  const pool = activeCards(next);
  checkLines(pool);
  // Keep retired wording reserved, including across free and restricted packs.
  const reserved = new Set<string>();
  const reserve = (text: string) => {
    reserved.add(wordingKey(text));
    reserved.add(cardKey(text));
  };
  for (const batch of [...history, proposal])
    for (const change of batch.changes) if (change.before !== null) reserve(change.before);
  for (const pack of releases as { prompts: string[]; answers: string[] }[])
    for (const text of [...pack.prompts, ...pack.answers]) reserve(text);
  const added = new Set([
    ...proposal.changes.flatMap((c) => (c.after === null ? [] : [c.after])),
    ...proposal.newPacks.flatMap((p) => [...p.prompts, ...p.answers]),
  ]);
  for (const text of added)
    if (reserved.has(wordingKey(text)) || reserved.has(cardKey(text)))
      throw new Error('Wording reserved by history or Daily release');

  let pairings = 0;
  const freshAnswers = pool.answers.filter((text) => added.has(text));
  for (const prompt of pool.prompts) {
    for (const answer of added.has(prompt) ? pool.answers : freshAnswers) {
      if (!safeLabel(prompt.replace('____', answer))) throw new Error('Unsafe pairing');
      pairings++;
    }
  }
  const cards = reviewCards(undefined, next);
  if (cards.some((c) => c.sentences.some((s) => !safeLabel(s))))
    throw new Error('Unsafe sample pairing');
  if (new Set(cards.map((c) => cardKey(c.text))).size !== cards.length)
    throw new Error('Duplicate card key');
  const samples = cards.filter((c) => added.has(c.text));
  const summary = {
    revision,
    digest: hash({ proposal, samples }),
    dailyUnchanged: daily.length,
    pairings,
    prompts: pool.prompts.length,
    answers: pool.answers.length,
    mappingDigest: hash(cards.map((c) => [c.id, c.text])),
  };
  return { proposal, summary, samples };
}

// A single fixed sibling doubles as a writer lock. Never truncate the original.
function apply(proposal: ReturnType<typeof prepare>['proposal']) {
  if (realpathSync(target) !== target) throw new Error('Refusing linked catalog path');
  const temp = `${target}.lock`;
  const fd = openSync(temp, 'wx');
  try {
    try {
      writeFileSync(fd, `${JSON.stringify([...history, proposal], null, 2)}\n`);
    } finally {
      closeSync(fd);
    }
    if (hash(JSON.parse(readFileSync(target, 'utf8'))) !== hash(updates))
      throw new Error('Catalog changed during preview');
    renameSync(temp, target);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

async function main() {
  const [command, digest, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    (command === 'apply' ? !digest : digest !== undefined) ||
    !['list', 'validate', 'preview', 'apply'].includes(command)
  )
    throw new Error(
      'Expected list, validate, preview or apply <preview-digest>. Proposals use stdin.',
    );
  if (command === 'list') return { revision, packs, daily };
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 512 * 1024) throw new Error('Proposal exceeds 512 KiB');
    chunks.push(chunk);
  }
  const { proposal, summary, samples } = prepare(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))),
  );
  if (command === 'validate') {
    const { digest: _digest, ...validation } = summary;
    return validation;
  }
  if (command === 'preview') return { ...summary, proposal, samples };
  if (digest !== summary.digest) throw new Error('Preview digest mismatch');
  apply(proposal);
  return { ...summary, applied: true };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await main()));
  } catch (error) {
    console.error(
      error instanceof SyntaxError
        ? 'Invalid JSON'
        : error instanceof Error
          ? error.message
          : 'Catalog error',
    );
    process.exitCode = 1;
  }
}
