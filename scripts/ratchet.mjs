import { readFileSync } from 'node:fs';
import next from './budgets.json' with { type: 'json' };
const previous = JSON.parse(readFileSync(process.argv[2], 'utf8'));
for (const [key, value] of Object.entries(previous)) {
  if (!Number.isSafeInteger(next[key]) || next[key] <= 0 || next[key] > value) {
    console.error('Performance budget missing or increased:', key, value, '->', next[key]);
    process.exitCode = 1;
  }
}
