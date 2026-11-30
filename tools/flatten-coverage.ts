// Copies the V8 coverage each project's tests wrote to `<from>/<project>/` into one folder, because `fallow health
// --coverage` reads only the files directly in the folder it is given.
//
// Usage: node tools/flatten-coverage.ts <from> <to>
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export function flattenCoverage(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  let copied = 0;

  for (const project of readdirSync(from, { withFileTypes: true })) {
    if (!project.isDirectory()) {
      continue;
    }

    for (const file of readdirSync(join(from, project.name))) {
      if (file.endsWith('.json')) {
        copyFileSync(
          join(from, project.name, file),
          join(to, `${project.name}-${file}`),
        );
        copied += 1;
      }
    }
  }

  if (copied === 0) {
    throw new Error(`${from} holds no coverage files: run the tests first`);
  }
}

if (import.meta.main) {
  const [from, to] = process.argv.slice(2);

  if (from === undefined || to === undefined) {
    console.error('Usage: node tools/flatten-coverage.ts <from> <to>');
    process.exit(2);
  }

  flattenCoverage(from, to);
}
