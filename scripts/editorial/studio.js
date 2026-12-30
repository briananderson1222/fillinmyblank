import { Drafts } from './drafts.js';
import { alternative } from './local-model.js';

const $ = (id) => document.getElementById(id);
const checks = [...document.querySelectorAll('#pairings [type=checkbox]')];
const events = new Map();
const decisions = { pass: 'Passed', revise: 'Revision requested', shortlist: 'Shortlisted' };
let desk, selected, checked, example, running;
let generation = 0;

async function read(input, signal) {
  const response = await fetch('/', {
    method: 'POST',
    signal,
    headers: { 'X-Studio': location.hash.slice(1) },
    body: JSON.stringify(input),
  });
  if (response.status === 403) throw new Error('Open the private link printed by the CLI.');
  const body = await response.json();
  if (!response.ok) throw new Error(body.message);
  return body;
}

function list(id, values) {
  $(id).replaceChildren(
    ...values.map((value) => {
      const item = document.createElement('li');
      if (Array.isArray(value)) {
        const [before, answer, after] = value;
        const mark = document.createElement('mark');
        mark.textContent = answer;
        item.append(before, mark, after);
      } else item.textContent = value;
      return item;
    }),
  );
}

const lines = (id) =>
  $(id)
    .value.split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
const copy = () => ({ prompts: lines('prompts'), answers: lines('answers') });
const wording = (version) => [...version.prompts, ...version.answers].join('\n');
const reason = () => $('reason').value.trim();
const dirty = () =>
  ['prompts', 'answers'].some((id) => $(id).value !== selected.copy[id].join('\n'));

const reviewed = () => !!checked && !dirty() && checks.every((c) => c.checked);

function controls() {
  const changed = dirty();
  $('keep').disabled = changed || !checked;
  $('generate').disabled = changed || !checked || !!running;
  $('save').disabled = !changed || !reason() || !wording(copy());
  $('reset').disabled = !changed;
  $('pass').disabled = $('revise').disabled = changed || !reason();
  $('shortlist').disabled = !!desk.pending || !reviewed() || !reason();
  $('download').disabled = !desk.pending;
  if (!checked) return;
  const version = `v${desk.versions.indexOf(selected) + 1}`;
  $('previewVersion').textContent = version;
  let next = `Check both items to shortlist ${version}.`;
  if (desk.pending) next = `${version} shortlisted · Pending human review`;
  else if (!reason()) next = `Add a reason above to shortlist ${version}.`;
  else if (reviewed()) next = `Ready to shortlist ${version}.`;
  $('next').textContent = next;
}

function closeRequest() {
  running?.abort();
  running = undefined;
  $('request').hidden = true;
  $('direction').value = $('result').textContent = '';
}

function invalidate() {
  closeRequest();
  generation++;
  desk.invalidate();
  checked = undefined;
  for (const c of checks) c.checked = false;
  $('previewVersion').textContent = $('next').textContent = '';
  $('pairings').hidden = true;
  $('status').textContent = '';
  controls();
}

// Confirm the exact saved version again at both decision and handoff.
// Ignore late responses after typing, changing checks or switching drafts.
async function review(action) {
  const ticket = ++generation;
  $('status').textContent = 'Checking against the calendar…';
  try {
    const next = await read({ source: selected.source, ...copy() });
    if (ticket !== generation) return;
    if (action && JSON.stringify(next) !== JSON.stringify(checked))
      throw new Error('Pairings changed. Select this version again and review the new preview.');
    $('status').textContent = '';
    if (action === 'download') {
      if (!desk.ready(selected, reason()) || !reviewed())
        throw new Error('Shortlist this version first');
      const link = document.createElement('a');
      const data = JSON.stringify([next.draft], null, 2);
      link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      link.download = `${next.draft.id}-pending.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      $('status').textContent = 'Pending human review. Move the download to .local/ and run';
      const command = document.createElement('code');
      command.textContent = `node scripts/editorial/cli.ts preview .local/${link.download} ${next.draft.id}`;
      $('status').append(command);
    } else if (action === 'shortlist') {
      record('shortlist');
    } else {
      checked = next;
      $('dailyCount').textContent = `(${next.daily.length})`;
      $('otherCount').textContent = `(${next.sentences.length})`;
      list('daily', next.daily);
      list('sentences', next.sentences);
      $('pairings').hidden = false;
      $('daily').scrollTop = $('sentences').scrollTop = 0;
      controls();
    }
  } catch (error) {
    if (ticket !== generation) return;
    invalidate();
    $('status').textContent = error.message;
  }
}

function choose(index) {
  $('include').checked = false;
  selected = desk.versions[index];
  $('prompts').value = selected.copy.prompts.join('\n');
  $('answers').value = selected.copy.answers.join('\n');
  $('reason').value = '';
  $('title').textContent = `Version ${index + 1} · ${selected.source.id}`;
  const iso = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('.000Z', ' UTC');
  const { startsAt, endsAt, expiresAt } = selected.source;
  $('window').textContent = [
    `Opens ${iso(startsAt)}`,
    `Ends ${iso(endsAt)}`,
    `Expires ${iso(expiresAt)}`,
  ].join('\n');
  showVersions(index);
  invalidate();
  review();
}

function showVersions(index) {
  $('versions').replaceChildren(
    ...desk.versions.map((v, i) => {
      const button = document.createElement('button');
      button.setAttribute('aria-pressed', String(i === index));
      const label = v.parent
        ? `${v.generated ? 'On-device AI · ' : ''}From v${v.parent} · ${v.reason}`
        : 'Source';
      const heading = document.createElement('strong');
      heading.textContent = `v${i + 1} · ${label}`;
      button.append(heading, `\n${wording(v.copy)}`);
      button.onclick = () => {
        if (canLeave()) {
          choose(i);
          $('versions').children[i].focus({ preventScroll: true });
        }
      };
      return button;
    }),
  );
  const active = $('versions').children[index];
  if (
    active.offsetTop < $('versions').scrollTop ||
    active.offsetTop + active.offsetHeight > $('versions').scrollTop + $('versions').clientHeight
  )
    $('versions').scrollTop = active.offsetTop;
}

function canLeave() {
  if (!dirty()) return true;
  $('status').textContent = 'Save this version with a reason or discard edits first.';
  $('reason').focus();
  return false;
}

function showLog() {
  list(
    'log',
    desk.decisions.map(
      ({ number, action, reason }) => `v${number} · ${decisions[action]} · ${reason}`,
    ),
  );
}

function record(action) {
  closeRequest();
  desk.record(selected, action, reason(), reviewed());
  showLog();
  if (action !== 'shortlist') {
    for (const c of checks) c.checked = false;
  }
  if (checked) generation++;
  $('status').textContent = action === 'shortlist' ? '' : decisions[action];
  controls();
}

$('events').onchange = () => {
  if (selected && !canLeave()) {
    $('events').value = desk.key;
    return;
  }
  desk?.invalidate();
  desk = events.get($('events').value);
  $('brief').value = desk.brief;
  const link = document.createElement('a');
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.textContent = link.href = desk.versions[0].source.sourceUrl;
  $('source').replaceChildren(link);
  showLog();
  choose(0);
};
$('save').onclick = () => {
  desk.revise(selected, copy(), reason());
  choose(desk.versions.length - 1);
};
$('reset').onclick = () => choose(desk.versions.indexOf(selected));
$('pass').onclick = () => record('pass');
function changeExample(version) {
  example = version?.copy;
  $('example').hidden = !example;
  $('sample').textContent = example ? wording(example) : '';
  if ($('include').checked) {
    $('include').checked = false;
    updateExample();
  }
}
$('keep').onclick = () => changeExample(selected);
$('forget').onclick = () => changeExample();

$('revise').onclick = () => {
  record('revise');
  writeBrief();
};

function updateExample() {
  const open = !$('request').hidden;
  resetDecision();
  if (open) writeBrief();
}
$('include').oninput = updateExample;

function writeBrief() {
  $('request').hidden = false;
  const { eventDate, locale } = selected.source;
  const lines = (cards) => [
    ...cards.prompts.map((text) => `Prompt: ${text}`),
    ...cards.answers.map((text) => `Answer: ${text}`),
  ];
  $('direction').value = [
    $('guidance').textContent.trim().replace(/\s+/g, ' '),
    `${eventDate} · ${locale}`,
    `Direction: ${desk.brief}`,
    `Feedback: ${reason()}`,
    'Rewrite these cards with one ____ per prompt and up to 96 characters per card.',
    ...lines(selected.copy),
    ...($('include').checked ? ['Style example', ...lines(example)] : []),
  ].join('\n');
}

$('generate').onclick = async () => {
  const task = new AbortController();
  running = task;
  controls();
  const result = $('result');
  result.textContent = 'Writing an alternative…';
  const timeout = setTimeout(() => {
    task.abort();
    running = undefined;
    result.textContent = 'Generation timed out. Try again or revise by hand.';
    controls();
  }, 45000);
  task.signal.onabort = () => clearTimeout(timeout);
  try {
    const suggestion = await alternative($('direction').value, task.signal);
    task.signal.throwIfAborted();
    if (!suggestion) {
      result.textContent =
        'No installed on-device model available. Use the brief below to revise by hand.';
      return;
    }
    result.textContent = 'Checking the new cards against the calendar…';
    const { draft } = await read({ source: selected.source, ...suggestion }, task.signal);
    task.signal.throwIfAborted();
    const copy = { prompts: draft.prompts, answers: draft.answers };
    if (desk.versions.some((v) => wording(v.copy) === wording(copy))) {
      result.textContent = 'That wording already exists. Try different feedback.';
      return;
    }
    desk.revise(selected, copy, reason(), true);
    const index = desk.versions.length - 1;
    showVersions(desk.versions.indexOf(selected));
    $('versions').scrollTop = $('versions').children[index].offsetTop;
    result.textContent = `Added v${index + 1}. Select it under Versions to review the pairings.`;
  } catch {
    if (running === task)
      result.textContent = 'Could not generate a valid alternative. Try again or revise by hand.';
  } finally {
    clearTimeout(timeout);
    if (running === task) {
      running = undefined;
      controls();
    }
  }
};
$('shortlist').onclick = () => review('shortlist');
$('download').onclick = () => review('download');

for (const id of ['prompts', 'answers', 'brief']) {
  $(id).oninput = () => {
    if (id === 'brief') $('include').checked = false;
    desk.brief = $('brief').value;
    invalidate();
    $('status').textContent = dirty()
      ? 'Save a version to preview these changes.'
      : 'Select a version to review again.';
  };
}
$('brief').onchange = () => {
  if (!dirty()) review();
};
function resetDecision() {
  if (checked) {
    generation++;
    $('status').textContent = '';
  }
  desk.invalidate();
  closeRequest();
  controls();
}
for (const input of [...checks, $('reason')]) input.oninput = resetDecision;

try {
  for (const source of await read(null)) {
    const key = [source.eventDate, source.locale, source.sourceUrl].join(' · ');
    if (!events.has(key)) {
      events.set(key, new Drafts(key));
      const event = source.id.replace(`-${source.eventDate}`, '');
      $('events').add(new Option(`${source.eventDate} · ${source.locale} · ${event}`, key));
    }
    events.get(key).add(source, { prompts: source.prompts, answers: source.answers });
  }
  $('events').onchange();
  document.querySelector('main').hidden = false;
} catch (error) {
  $('error').textContent = error.message;
}
