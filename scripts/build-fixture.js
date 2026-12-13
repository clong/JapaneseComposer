import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// build.js replaces dist/ next to its scripts directory. Give each test a
// separate project root so concurrent builds cannot remove each other's files.
export async function createBuildFixture(t) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const fixture = await fs.mkdtemp(path.join(tmpdir(), 'jc-build-'));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  await fs.cp(path.join(root, 'scripts'), path.join(fixture, 'scripts'), {
    recursive: true,
    filter: source => path.basename(source) !== 'fixtures'
  });
  for (const name of ['src', 'node_modules']) {
    await fs.symlink(path.join(root, name), path.join(fixture, name), 'junction');
  }
  for (const name of ['package.json', 'THIRD_PARTY_NOTICES.md']) {
    await fs.copyFile(path.join(root, name), path.join(fixture, name));
  }
  return fixture;
}
