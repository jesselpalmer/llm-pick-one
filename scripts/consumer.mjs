// Outside the checkout, self-references cannot accidentally satisfy these imports.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, posix, resolve} from 'node:path';

const read = path => readFileSync(path, 'utf8');
const {name, version, files} = JSON.parse(read('package.json'));
const archive = resolve(process.argv[2] ?? `${name}-${version}.tgz`);
const entries = execFileSync('tar', ['tzf', archive], {encoding: 'utf8'}).trim().split('\n');
assert.deepEqual(entries.sort(), [...files, 'LICENSE', 'README.md', 'package.json']
  .map(file => 'package/' + file).sort());

const dir = mkdtempSync(join(tmpdir(), 'choice-'));
const run = (bin, ...args) => execFileSync(bin, args, {cwd: dir, stdio: 'inherit'});
const write = (file, data) => writeFileSync(join(dir, file), data);
try {
  write('package.json', '{"private":true}');
  run('npm', 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', archive);
  const installed = join(dir, 'node_modules', name);
  // Check local Markdown links against the archive, including links between guides.
  for (const entry of entries.filter(path => path.endsWith('.md'))) {
    const markdown = read(join(installed, entry.slice('package/'.length)));
    for (const [, href] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (href.startsWith('https://') || href.startsWith('#')) continue;
      const target = posix.join(posix.dirname(entry), href.split('#')[0]);
      assert.ok(entries.includes(target), `${entry} links to missing file ${href}`);
    }
  }
  const quickstart = read(join(installed, 'README.md')).split('```js\n')[1].split('```')[0];
  write('quickstart.mjs', quickstart);
  run(process.execPath, 'quickstart.mjs');

  const probe = `import {decide, type Decision, type Result} from 'llm-pick-one';
const input: Decision<number> = {
  requestId: 'probe', options: [{id: 'a', value: 0}], budgetMs: 1000,
  invoke: async () => ({kind: 'body', data: 'a'}),
  decode: id => typeof id === 'string' ? {kind: 'read', id, fields: undefined}
                                     : {kind: 'invalid', why: 'shape'}
};
async function check() {
  const result: Result<number, undefined> = await decide(input);
  if (result.kind !== 'selected' || result.value !== 0) throw Error('wrong binding');
}
void check();`;
  for (const [file, output, declaration, flags] of [
    ['esm.mts', 'esm.mjs', 'index.d.ts', ['--module', 'nodenext']],
    ['cjs.cts', 'cjs.cjs', 'index.d.cts', ['--module', 'nodenext']],
    ['classic.ts', 'classic.js', 'index.d.cts',
      ['--module', 'commonjs', '--moduleResolution', 'node', '--ignoreDeprecations', '6.0']],
  ]) {
    write(file, probe);
    const list = execFileSync(process.execPath, [resolve('node_modules/typescript/bin/tsc'),
      '--strict', '--target', 'es2022', '--listFiles', ...flags, file], {cwd: dir, encoding: 'utf8'});
    assert.ok(list.includes(join(dir, 'node_modules', name, 'dist', declaration)));
    run(process.execPath, output);
    console.log(file, 'passed with', declaration);
  }
  run(process.execPath, join(installed, 'example/run.mjs'));
} finally {
  rmSync(dir, {recursive: true, force: true});
}
