import assert from 'node:assert/strict';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {decide} from 'llm-pick-one';
import {assist, decode, newDocument} from './workflow.mts';
import {openAI} from './openai.mts';

const content = '{"id":"assign-review"}';
const message = {role: 'assistant', refusal: null, content};
const complete = {finish_reason: 'stop', message};
const answer = (choice: unknown) => Response.json({choices: [choice]});
const input = {note: 'Check the figures.', ids: ['assign-review']} as const;

beforeEach(() => {
  vi.useFakeTimers({toFake: ['performance', 'setTimeout', 'clearTimeout']});
});
afterEach(() => {
  vi.useRealTimers();
});

it('sends only permitted labels and the note, then executes with host arguments', async () => {
  const doc = newDocument();
  doc.permissions.delete('save-draft');
  const send = vi.fn<typeof fetch>(async () => answer(complete));
  expect(await assist(doc, openAI('fixture', send))).toContain('executed');
  const [url, init] = send.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/chat/completions');
  expect(init).toMatchObject({
    method: 'POST', redirect: 'error',
    headers: {Authorization: 'Bearer fixture', 'Content-Type': 'application/json'},
  });
  assert.ok(typeof init?.body === 'string');
  expect(JSON.parse(init.body)).toEqual({
    model: 'gpt-4.1-mini',
    store: false,
    messages: [
      {role: 'system', content: expect.any(String)},
      {role: 'user', content: doc.note},
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'next_action',
        strict: true,
        schema: {
          type: 'object', required: ['id'], additionalProperties: false,
          properties: {id: {type: 'string', enum: ['assign-review']}},
        },
      },
    },
  });
  expect(doc.events).toEqual([{task: 'review', id: 'draft-7', revision: 1, queue: 'editors'}]);
});

it('saves the current draft when the model selects save-draft', async () => {
  const doc = newDocument();
  doc.permissions.delete('assign-review');
  const save = {...complete, message: {...message, content: '{"id":"save-draft"}'}};
  expect(await assist(doc, openAI('fixture', async () => answer(save)))).toBe(
    'selected save-draft, executed revision 1',
  );
  expect(doc.events).toEqual([{task: 'save', id: 'draft-7', revision: 1}]);
});

it.each([null, {choices: 'bad'}, {choices: [null]}, {choices: [complete, complete]}])(
  'rejects malformed or ambiguous provider envelopes %j',
  async envelope => {
    const doc = newDocument();
    const provider = openAI('fixture', async () => Response.json(envelope));
    expect(await assist(doc, provider)).toBe('incomplete');
    expect(doc.events).toEqual([]);
  },
);

it.each([null, 42, {id: 'assign-review'}, 'null', '"assign-review"', '{"id":null}'])(
  'rejects a body without a single string ID %j',
  data => {
    expect(decode(data)).toEqual({kind: 'invalid', why: 'shape'});
  },
);

it.each([
  [{...complete, message: {...message, refusal: 'declined'}}, 'refused'],
  [{finish_reason: 'length', message: {...message, refusal: 'declined'}}, 'refused'],
  [{finish_reason: 'content_filter', message}, 'incomplete'],
  [{finish_reason: 'length', message}, 'incomplete'],
  [{message}, 'incomplete'],
  [{...complete, message: {...message, refusal: false}}, 'incomplete'],
  [{...complete, message: {...message, content: '{'}}, 'invalid syntax'],
  [{...complete, message: {...message, content: '{"id":"assign-review","queue":"other"}'}}, 'invalid shape'],
])('rejects unsafe completion %j', async (choice, expected) => {
  const doc = newDocument();
  expect(await assist(doc, openAI('fixture', async () => answer(choice)))).toBe(expected);
  expect(doc.events).toEqual([]);
});

it('makes no hidden retries, including on temporary unavailability', async () => {
  const send = vi.fn(async () => new Response(null, {status: 503}));
  expect(await assist(newDocument(), openAI('fixture', send))).toBe('provider');
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([[503, 2], [401, 1], [429, 1]])('only retries HTTP 503 when the caller opts in (%i)', async (status, attempts) => {
  const send = vi.fn(async () => new Response(null, {status}));
  const provider = openAI('fixture', send);
  const result = await decide({
    requestId: 'retry', options: [{id: input.ids[0], value: 10}], budgetMs: 50, retries: 1,
    invoke: signal => provider(input, signal), decode,
  });
  expect(result).toMatchObject({kind: 'provider', status, attempts, transient: status === 503});
  expect(send).toHaveBeenCalledTimes(attempts);
});

it('passes cancellation to transport at the deadline and ignores a late success', async () => {
  const doc = newDocument();
  const delayed = Promise.withResolvers<Response>();
  const send = vi.fn<typeof fetch>(() => delayed.promise);
  const pending = assist(doc, openAI('fixture', send), 50);
  const signal = send.mock.calls[0][1]?.signal;
  assert.ok(signal);
  vi.advanceTimersByTime(49);
  expect(signal.aborted).toBe(false);
  vi.advanceTimersByTime(1);
  expect(signal.aborted).toBe(true);
  expect(await pending).toBe('timeout');
  delayed.resolve(answer(complete));
  await vi.advanceTimersByTimeAsync(1);
  expect(doc.events).toEqual([]);
});

it('requires a key before dispatch', () => {
  expect(() => openAI('')).toThrow('OPENAI_API_KEY');
});
