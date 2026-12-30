# Maintain evergreen cards

Use Node 24 after `npm ci` in a trusted checkout. Only a local operator with write access should run `apply`. The commands read no player data and make no requests. Keep house cards, names and credentials out of all inputs. Never expose these commands through a web handler.

## Export and review

```sh
mkdir -p .local
node scripts/editorial/catalog.ts list > .local/catalog.json
```

The snapshot contains an opaque `revision`, all packs (including House mix), and the 365 actual Daily challenges. A pack has `id`, `name`, `restricted`, `prompts` (black cards) and `answers` (white cards). Positions start at zero. A retired position is `null`. The permanent editorial ID for prompt index 0 in House mix is `starter-p1`, and answer index 0 is `starter-a1`. Never compact these arrays.

Use the exact snapshot revision in the editor's JSON export. The [exchange schema](../packages/contracts/src/catalog.ts) accepts up to 512 changes and one new pack per proposal, with at least one operation. Pass UTF-8 JSON up to 512 KiB on standard input. Output is JSON on standard output. Errors exit nonzero.

| Operation | index | before | after |
| --- | --- | --- | --- |
| add | null | null | New wording |
| edit | Current position | Exact current wording | Replacement |
| retire | Current position | Exact current wording | null |

Each change also requires `op`, `pack` (ID) and `field` (`prompts` or `answers`). Edits retire the old position and append a new card. Additions append in proposal order. Each old position can change once. Retired wording stays reserved, including restricted content. Existing packs keep their entitlement rules. Leave at least one active prompt and answer in each pack.

Cards must be 2–96 characters. Use one inline `____` per prompt, without a fixed article or number agreement. Use an inline noun phrase without final punctuation for an answer. The CLI rejects normalized duplicates, unsafe copy and collisions with retained Daily releases. Match exact text against `daily[].prompt` and `daily[].answers` to see protected slots. The CLI names the affected challenge if a change would remove one. Add an alternative or plan a separately reviewed edition. The current rotation reads its original slots even when earlier positions retire.

New packs are free and require exactly 61 prompts and 246 answers. Choose a unique 2–32 character lowercase ID beginning with a letter, using letters, digits and single hyphen separators. Names are 2–48 characters. The [Under the big top draft](../tests/editorial/big-top.json) is a standalone example outside the game. To create a preview proposal for that draft locally, run the following from the repository root.

```sh
node --input-type=module <<'JS' > .local/proposal.json
import snapshot from './.local/catalog.json' with { type: 'json' };
import theme from './tests/editorial/big-top.json' with { type: 'json' };
console.log(JSON.stringify({
  schema: 'fimb-catalog/v1', revision: snapshot.revision, changes: [], newPacks: [theme]
}));
JS
node scripts/editorial/catalog.ts validate < .local/proposal.json
node scripts/editorial/catalog.ts preview < .local/proposal.json > .local/preview.json
```

Review the exact proposal, affected IDs and totals. Preview includes ten sample sentences per new card. The safety filter checks every new pairing against the resulting evergreen pool. Read each sample aloud and inspect the theme as a whole for grammar, repetition, unsafe combinations and private references. Automated screening cannot attest to editorial quality.

## Operator handoff

After reviewing the proposal, supply the `digest` from that preview. This binds the proposal and samples to the revision. A digest is public and conveys no authority.

```sh
node scripts/editorial/catalog.ts apply "$DIGEST" < .local/proposal.json
git diff -- packages/engine/src/packs/updates.json
node scripts/editorial/cli.ts audit --all
```

Apply revalidates and atomically replaces only [the local update history](../packages/engine/src/packs/updates.json), appending one batch. It uses an exclusive sibling lock. Stop concurrent writers and check for interrupted work before removing a leftover lock. If the revision changed, export a fresh list and reconcile differences before previewing again. Already dealt text remains in existing snapshots. Retiring a line affects future deals and does not erase earlier hands or highlights.

Apply leaves a source diff for human review. It never edits the original packs, approval calendar, release files or test pins. Review the active ID and text mapping against the diff before changing the [catalog pins](../tests/catalog.test.ts) in a separate content change. The preview's `mappingDigest` helps verify that review. Existing counts and pins intentionally fail for changed editions until reviewed. Check entitlement tests, the eight-player deal, the unchanged Daily rotation and bundle budgets with `npm run ci` using a disposable test database. Publication remains a separate operation.
