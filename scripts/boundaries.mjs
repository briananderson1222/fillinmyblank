import { globSync, readFileSync } from 'node:fs';
import { resolve, sep, dirname } from 'node:path';
import ts from 'typescript';

const workspaceRules = {
  'packages/engine': ['@fimb/contracts'],
  'packages/contracts': ['zod'],
  'apps/game': ['@fimb/contracts', '@fimb/contracts/bots', '@fimb/contracts/home'],
  'apps/api': ['@fimb/engine', '@fimb/contracts'],
};
for (const [root, allowed] of Object.entries(workspaceRules)) {
  const manifest = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
  const deps = Object.keys(manifest.dependencies ?? {});
  if (root.startsWith('packages/'))
    for (const dep of deps) {
      if (!allowed.includes(dep)) throw new Error(`Unreviewed shared package dependency: ${dep}`);
    }
  for (const file of globSync(`${root}/{app,src}/**/*.{ts,tsx}`)) {
    for (const { fileName: id } of ts.preProcessFile(readFileSync(file, 'utf8'), true, true)
      .importedFiles) {
      if (id.startsWith('.') && resolve(dirname(file), id).startsWith(resolve(root) + sep))
        continue;
      if (id.startsWith('node:') && root === 'apps/api') continue;
      if (id.startsWith('@fimb/') && !allowed.includes(id))
        throw new Error(`Forbidden workspace import: ${id}`);
      if (deps.some((dep) => id === dep || id.startsWith(`${dep}/`))) continue;
      throw new Error(`${file} imports an undeclared dependency or crosses a boundary: ${id}`);
    }
  }
}
