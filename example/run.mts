import assert from 'node:assert/strict';
import type {Attempt} from 'llm-pick-one';
import {assist, newDocument} from './workflow.mts';
import {openAI} from './openai.mts';

const doc = newDocument();
const args = process.argv.slice(2);
if (args.length === 0) {
  console.log('Scripted provider. No network calls.');
  const reply = (id: string): Attempt => ({kind: 'body', data: JSON.stringify({id})});
  const review = async () => reply('assign-review');
  function show(actual: string, expected: string) {
    assert.equal(actual, expected);
    console.log(actual);
  }

  show(await assist(doc, review), 'selected assign-review, executed revision 1');
  show(await assist(doc, async () => reply('publish')), 'invalid unknown-id');
  // The provider never settles. Only the deadline can win, even on a slow machine.
  show(await assist(doc, () => new Promise(() => {}), 20), 'timeout');

  const delayed = Promise.withResolvers<Attempt>();
  const old = assist(doc, () => delayed.promise);
  doc.revision++;
  doc.note = 'New figures arrived. Review the updated draft.';
  delayed.resolve(reply('assign-review'));
  show(await old, 'selected assign-review, stale');
  show(await assist(doc, review), 'selected assign-review, executed revision 2');

  const pending = assist(doc, review);
  doc.permissions.delete('assign-review');
  show(await pending, 'selected assign-review, permission revoked');
  assert.deepEqual(doc.events.map(event => event.revision), [1, 2]);
} else if (args.length === 1 && args[0] === '--live') {
  console.log('Live OpenAI request. Document actions remain in memory.');
  console.log(await assist(doc, openAI(process.env.OPENAI_API_KEY), 30_000));
} else {
  throw new Error('Usage: node example/run.mjs [--live]');
}
