// Regenerates the package.json manifests baked into the custom E2B template
// from the live boilerplate definitions, so the template's pre-installed
// node_modules can never silently drift from what createBoilerplateProject
// actually writes into a sandbox.
//
// Run from the repo root (needs .env for the storage import chain):
//   npx tsx --env-file=.env infra/e2b-template/extract-manifests.ts
//
// Then rebuild the template (see README.md) whenever this changes the output.
import { writeFileSync, mkdirSync } from 'fs';
import { createHash } from 'crypto';
import path from 'path';
import { getBoilerplateTemplate } from '../../server/lib/boilerplate';

const STACKS = ['react-vite', 'expo'] as const;

async function main() {
  const outRoot = path.join(process.cwd(), 'infra/e2b-template');
  const hashes: string[] = [];

  for (const stack of STACKS) {
    const files = await getBoilerplateTemplate(stack);
    const pkg = files.find((f) => f.path === 'package.json');
    if (!pkg) throw new Error(`No package.json in ${stack} boilerplate`);

    const dir = path.join(outRoot, stack);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), pkg.content);

    const hash = createHash('sha256').update(pkg.content).digest('hex');
    hashes.push(`${stack} ${hash}`);
    console.log(`Wrote ${stack}/package.json (sha256 ${hash.slice(0, 12)})`);
  }

  const version = createHash('sha256')
    .update(hashes.join('\n'))
    .digest('hex')
    .slice(0, 12);
  writeFileSync(path.join(outRoot, 'VERSION'), `${version}\n`);
  console.log(`Template VERSION: ${version}`);
  console.log('Now rebuild the E2B template — see infra/e2b-template/README.md');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
