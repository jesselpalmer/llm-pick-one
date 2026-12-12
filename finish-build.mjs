import assert from 'node:assert/strict';
import {renameSync} from 'node:fs';
import {createRequire} from 'node:module';

// Both compiles start at index.ts. Give Node and TypeScript matching module extensions.
renameSync('dist/cjs/index.js', 'dist/index.cjs');
renameSync('dist/cjs/index.d.ts', 'dist/index.d.cts');

const require = createRequire(import.meta.url);
for (const {decide} of [await import('llm-pick-one'), require('llm-pick-one')]) {
  const result = await decide({
    requestId: 'package-check',
    options: [{id: 'a', value: 42}],
    budgetMs: 1000,
    invoke: async () => ({kind: 'body', data: 'a'}),
    decode: (id) => ({kind: 'read', id, fields: undefined}),
  });
  assert.equal(result.kind, 'selected');
  assert.equal(result.value, 42);
}
