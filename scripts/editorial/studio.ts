import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { dailyCalendar } from '@fimb/contracts';
import { validatePacks } from '../../apps/api/src/daily/calendar.ts';
import { pairings, preview, validateRelease } from './review.ts';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

function sources(file: string) {
  const drafts = dailyCalendar.parse(read(file));
  if (!drafts.length) throw new Error('No drafts in this file. Try another discovery window.');
  for (const draft of drafts) {
    if (draft.release.status !== 'draft') throw new Error('Open a draft-only file');
    // Siblings compete for one event, so check provenance separately.
    validatePacks([draft]);
  }
  return drafts;
}

// Every pairing uses at least one draft card. Mark its blank or answer in a
// second pass so repeated words cannot move the highlight. NUL is not legal
// card text. Two adjacent markers occur when both cards come from the draft.
function parts(lines: string[], marked: string[]) {
  return lines.map((line, i) => {
    const split = marked[i].split(/\0+/);
    if (split.length !== 3 || split.join('') !== line) throw new Error('Preview mismatch');
    return split;
  });
}

// This process can read two operator-selected files. It has no save or approval route.
export async function openStudio(file: string, calendar: string, clock = Date.now) {
  sources(file);
  const key = randomUUID();
  const assets = new Map([
    ['/', ['text/html', 'studio.html']],
    ['/drafts.js', ['text/javascript', 'drafts.js']],
    ['/local-model.js', ['text/javascript', 'local-model.js']],
    ['/studio.js', ['text/javascript', 'studio.js']],
    ['/studio.css', ['text/css', 'studio.css']],
  ]);
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    const host = `127.0.0.1:${req.socket.localPort}`;
    if (req.headers.host !== host) return res.writeHead(403).end();
    const asset = assets.get(req.url ?? '');
    if (req.method === 'GET' && asset) {
      res.setHeader('Content-Type', `${asset[0]}; charset=utf-8`);
      return res.end(readFileSync(new URL(asset[1], import.meta.url)));
    }
    if (
      req.method !== 'POST' ||
      req.url !== '/' ||
      req.headers.origin !== `http://${host}` ||
      req.headers['x-studio'] !== key
    )
      return res.writeHead(403).end();

    res.setHeader('Content-Type', 'application/json');
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 32 * 1024) return res.writeHead(413).end();
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const drafts = sources(file);
      if (input === null) return res.end(JSON.stringify(drafts));
      const original = drafts.find((d) => d.id === input.source?.id);
      if (!original || !isDeepStrictEqual(original, input.source))
        throw new Error('Source draft changed. Reload and review the new source.');
      const now = clock();
      const current = validateRelease(read(calendar), now);
      const candidate = { ...original, prompts: input.prompts, answers: input.answers };
      const { draft, daily, sentences } = preview([candidate], original.id, current, now);
      const marked = pairings(
        {
          ...draft,
          prompts: draft.prompts.map((text) => text.replace('____', '\0____\0')),
          answers: draft.answers.map((text) => `\0${text}\0`),
        },
        current,
      );
      res.end(
        JSON.stringify({
          draft,
          daily: parts(daily, marked.daily),
          sentences: parts(sentences, marked.sentences),
        }),
      );
    } catch (error) {
      const message =
        error instanceof Error && error.name === 'Error'
          ? error.message
          : 'Check the draft and calendar files. Use up to 8 prompts and 24 answers, 2–96 characters per line and one ____ per prompt.';
      res.writeHead(400).end(JSON.stringify({ message }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing local port');
  return { server, url: `http://127.0.0.1:${address.port}/#${key}` };
}
