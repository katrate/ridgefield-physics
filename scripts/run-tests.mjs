// Compiles tests/*.test.ts to CommonJS in .tmp-tests/ and runs each one.
// Kept dependency-free (no test framework) — plain tsc + node.
import { execSync } from 'node:child_process';
import { readdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const OUT = '.tmp-tests';
const testFiles = existsSync('tests')
  ? readdirSync('tests').filter((f) => f.endsWith('.test.ts')).map((f) => join('tests', f))
  : [];

if (testFiles.length === 0) {
  console.log('No tests found.');
  process.exit(0);
}

rmSync(OUT, { recursive: true, force: true });

try {
  execSync(
    [
      'npx tsc',
      ...testFiles,
      '--ignoreConfig',
      '--outDir', OUT,
      '--module', 'commonjs',
      '--target', 'es2022',
      '--esModuleInterop',
      '--skipLibCheck',
      '--strict',
    ].join(' '),
    { stdio: 'inherit' },
  );
} catch {
  console.error('Test compilation failed.');
  process.exit(1);
}

writeFileSync(join(OUT, 'package.json'), '{"type":"commonjs"}');

let failed = false;
for (const f of testFiles) {
  const js = join(OUT, f.replace(/\.ts$/, '.js'));
  console.log(`\n--- ${f} ---`);
  try {
    execSync(`node ${js}`, { stdio: 'inherit' });
  } catch {
    failed = true;
  }
}

process.exit(failed ? 1 : 0);
