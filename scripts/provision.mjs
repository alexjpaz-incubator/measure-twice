// Creates the R2 bucket if it doesn't exist yet. Safe to run on every deploy.
import { execFileSync } from 'node:child_process';

const BUCKET = 'measure-twice-files';

try {
  execFileSync('npx', ['wrangler', 'r2', 'bucket', 'create', BUCKET], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  console.log(`Created R2 bucket ${BUCKET}`);
} catch (err) {
  const out = `${err.stdout}${err.stderr}`;
  if (!/already exists|10004/i.test(out)) {
    console.error(out);
    throw err;
  }
  console.log(`R2 bucket ${BUCKET} exists`);
}
