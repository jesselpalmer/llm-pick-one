import {getEventListeners} from 'node:events';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {decide, type Attempt, type Readout} from './index.ts';

function pendingAttempt() {
  let resolve!: (value: Attempt) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Attempt>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return {promise, resolve, reject};
}

const body = (data: unknown): Attempt => ({kind: 'body', data});
const busy = {kind: 'provider', transient: true, status: 429} as const;
const decode = (id: unknown): Readout<string> =>
  typeof id === 'string' || id === null
    ? {kind: 'read', id, fields: 'fresh'}
    : {kind: 'invalid', why: 'shape'};
const request = {
  requestId: 'first',
  options: [{id: 'A', value: 0}],
  budgetMs: 20,
  invoke: async () => body('A'),
  decode,
};

beforeEach(() => {
  vi.useFakeTimers({toFake: ['performance', 'setTimeout', 'clearTimeout']});
});
afterEach(() => {
  const pending = vi.getTimerCount();
  vi.useRealTimers();
  expect(pending).toBe(0);
});

describe('one offered value per request', () => {
  it('snapshots bindings, callbacks, flags and limits before concurrent calls reuse labels', async () => {
    const first = pendingAttempt();
    const invoke = vi.fn(request.invoke).mockReturnValueOnce(first.promise);
    const pair = {...request.options[0]};
    const input = {
      ...request,
      options: [pair],
      invoke,
      retries: 1,
      allowNone: false,
      signal: new AbortController().signal,
    };
    const pending = decide(input);
    pair.value = 99;
    input.options.push({id: 'B', value: 1});
    input.options = [{id: 'A', value: 2}];
    input.requestId = 'second';
    input.retries = 0;
    input.budgetMs = 1;
    input.allowNone = true;
    input.invoke = vi.fn(async () => body(null));
    input.decode = () => decode(null);
    input.signal = AbortSignal.abort();
    await expect(
      decide({...request, requestId: input.requestId, options: input.options}),
    ).resolves.toMatchObject({
      requestId: 'second',
      value: 2,
    });
    vi.advanceTimersByTime(5);
    first.resolve(busy);
    await expect(pending).resolves.toEqual({
      requestId: 'first',
      attempts: 2,
      elapsedMs: 5,
      kind: 'selected',
      id: 'A',
      value: 0,
      fields: 'fresh',
    });
  });

  it('allows an explicit pass even with no offers', async () => {
    await expect(
      decide({...request, options: [], allowNone: true, invoke: async () => body(null)}),
    ).resolves.toEqual({
      requestId: 'first',
      attempts: 1,
      elapsedMs: 0,
      kind: 'none',
      fields: 'fresh',
    });
  });

  it.each([
    [body(null), {kind: 'invalid', why: 'shape'}],
    [body({}), {kind: 'invalid', why: 'shape'}],
    [body('a'), {kind: 'invalid', why: 'unknown-id'}],
    [body(' A '), {kind: 'invalid', why: 'unknown-id'}],
    [Object.assign({kind: 'refused' as const}, {raw: 'private'}), {kind: 'refused'}],
    [{kind: 'incomplete'}, {kind: 'incomplete'}],
    [
      {kind: 'provider', transient: false},
      {kind: 'provider', transient: false},
    ],
  ] satisfies [Attempt, object][])('stops on %j without retrying', async (answer, expected) => {
    const invoke = vi.fn(async () => answer);
    await expect(decide({...request, retries: 2, invoke})).resolves.toEqual({
      requestId: 'first',
      attempts: 1,
      elapsedMs: 0,
      ...expected,
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    {options: []},
    {options: [{id: ' ', value: 1}]},
    {options: [...request.options, ...request.options]},
    {budgetMs: 0},
    {budgetMs: Infinity},
    {budgetMs: NaN},
    {budgetMs: 2 ** 31},
    {retries: -1},
    {retries: 1.5},
    {retries: 2 ** 53},
  ])('rejects bad configuration before dispatch (%j)', async (config) => {
    const invoke = vi.fn(request.invoke);
    await expect(decide({...request, ...config, invoke})).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('one deadline across all attempts', () => {
  it('defaults to zero retries and reports the final transient failure on exhaustion', async () => {
    const invoke = vi.fn(async (): Promise<Attempt> => busy);
    await expect(decide({...request, invoke})).resolves.toMatchObject({...busy, attempts: 1});
    invoke.mockResolvedValueOnce(busy).mockResolvedValueOnce({...busy, status: 503});
    await expect(decide({...request, invoke, retries: 1})).resolves.toMatchObject({
      ...busy,
      status: 503,
      attempts: 2,
    });
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('expires a hung retry on the original clock, even when it ignores abort', async () => {
    const first = pendingAttempt();
    const invoke = vi.fn(() => new Promise<Attempt>(() => {})).mockReturnValueOnce(first.promise);
    const pending = decide({...request, invoke, retries: 2});
    vi.advanceTimersByTime(15);
    first.resolve(busy);
    await vi.advanceTimersByTimeAsync(5);
    await expect(pending).resolves.toEqual({
      requestId: 'first',
      kind: 'timeout',
      attempts: 2,
      elapsedMs: 20,
    });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('does not dispatch after pre-abort', async () => {
    const invoke = vi.fn(request.invoke);
    await expect(decide({...request, invoke, signal: AbortSignal.abort()})).resolves.toMatchObject({
      kind: 'cancelled',
      attempts: 0,
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each(['resolve', 'reject'])(
    'cancels promptly and observes late %s without decoding',
    async (settlement) => {
      const caller = new AbortController();
      const late = pendingAttempt();
      const read = vi.fn(decode);
      const invoke = vi.fn<(signal: AbortSignal) => Promise<Attempt>>(() => late.promise);
      const pending = decide({...request, signal: caller.signal, invoke, decode: read});
      caller.abort();
      await expect(pending).resolves.toMatchObject({kind: 'cancelled', attempts: 1});
      expect(invoke.mock.calls[0][0].aborted).toBe(true);
      expect(getEventListeners(caller.signal, 'abort')).toHaveLength(0);
      if (settlement === 'resolve') late.resolve(body('A'));
      else late.reject(new Error('late fault'));
      await vi.advanceTimersByTimeAsync(30);
      expect(read).not.toHaveBeenCalled();
      await expect(pending).resolves.toMatchObject({kind: 'cancelled'});
    },
  );

  it('counts snapshot time and skips dispatch if setup used the budget', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const invoke = vi.fn(request.invoke);
    const options = [
      {
        id: 'A',
        get value() {
          now = 20;
          return 1;
        },
      },
    ];
    await expect(decide({...request, options, invoke})).resolves.toMatchObject({
      kind: 'timeout',
      attempts: 0,
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each(['resolve', 'reject', 'retry', 'abort', 'decode', 'decode-throw'])(
    'expiry wins at equality before delayed timers fire (%s)',
    async (race) => {
      let now = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      const caller = new AbortController();
      const pending = decide({
        ...request,
        signal: caller.signal,
        retries: 1,
        async invoke(signal) {
          signal.addEventListener('abort', () => caller.abort());
          if (!race.startsWith('decode')) now = 20;
          if (race === 'abort') caller.abort();
          if (race === 'reject') throw new Error('late');
          return race === 'retry' ? busy : body('A');
        },
        decode(data) {
          now = 20;
          if (race === 'decode-throw') throw new Error('late');
          return decode(data);
        },
      });
      await expect(pending).resolves.toEqual({
        requestId: 'first',
        kind: 'timeout',
        elapsedMs: 20,
        attempts: 1,
      });
      expect(getEventListeners(caller.signal, 'abort')).toHaveLength(0);
    },
  );

  it('honors cancellation during decoding even if decoding then throws', async () => {
    const caller = new AbortController();
    await expect(
      decide({
        ...request,
        signal: caller.signal,
        decode() {
          caller.abort();
          throw new Error('lost');
        },
      }),
    ).resolves.toMatchObject({kind: 'cancelled'});
  });

  it.each(['sync', 'async', 'decoder'])(
    'rejects active %s faults after cleanup without retry',
    async (source) => {
      const fault = new Error('local');
      const caller = new AbortController();
      const invoke = vi.fn(() => {
        if (source === 'sync') throw fault;
        if (source === 'async') return Promise.reject<Attempt>(fault);
        return request.invoke();
      });
      await expect(
        decide({
          ...request,
          retries: 2,
          signal: caller.signal,
          invoke,
          decode() {
            throw fault;
          },
        }),
      ).rejects.toBe(fault);
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(getEventListeners(caller.signal, 'abort')).toHaveLength(0);
    },
  );
});
