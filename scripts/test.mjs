// `npm test` entry point. On Windows a shell can start with a lower-case drive letter (`c:\...`, e.g. the VS Code
// terminal). Vitest then loads itself under two spellings of one path and the first hook in tests/setup.ts fails with
// "Vitest failed to find the current suite". Re-running from the canonical path avoids it; the vitest config is unchanged.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));
const vitest = realpathSync.native(fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url)));
const result = spawnSync(process.execPath, [vitest, 'run', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
process.exit(result.status ?? 1);
