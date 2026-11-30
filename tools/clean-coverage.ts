// Empties the folder a project's tests write their V8 coverage to, so coverage from an earlier run does not count.
//
// Usage: node tools/clean-coverage.ts <project>
import { rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export function cleanCoverage(root: string, project: string): void {
  const folder = resolve(root, project);

  if (dirname(folder) !== resolve(root)) {
    throw new Error(
      `${JSON.stringify(project)} names no project folder directly inside ${root}`,
    );
  }

  rmSync(folder, { recursive: true, force: true });
}

if (import.meta.main) {
  const [project] = process.argv.slice(2);

  if (project === undefined) {
    console.error('Usage: node tools/clean-coverage.ts <project>');
    process.exit(2);
  }

  cleanCoverage('dist/coverage/v8', project);
}
