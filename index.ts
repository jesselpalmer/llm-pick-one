export type Attempt =
  | {kind: 'body'; data: unknown}
  | {kind: 'refused'}
  | {kind: 'incomplete'}
  | {kind: 'provider'; transient: boolean; status?: number};

export type Readout<F> =
  {kind: 'read'; id: string | null; fields: F} | {kind: 'invalid'; why: 'syntax' | 'shape'};

type Outcome<V, F> =
  | {kind: 'selected'; id: string; value: V; fields: F}
  | {kind: 'none'; fields: F}
  | {kind: 'invalid'; why: 'syntax' | 'shape' | 'unknown-id'}
  | Exclude<Attempt, {kind: 'body'}>
  | {kind: 'timeout'}
  | {kind: 'cancelled'};

export type Result<V, F> = {requestId: string; attempts: number; elapsedMs: number} & Outcome<V, F>;

export interface Decision<V extends string | number, F = undefined> {
  requestId: string;
  options: readonly {id: string; value: V}[];
  allowNone?: boolean;
  budgetMs: number;
  signal?: AbortSignal;
  retries?: number;
  invoke(signal: AbortSignal): Promise<Attempt>;
  decode(data: unknown): Readout<F>;
}

/**
 * Binds a decoded label to a scalar from this request. The caller owns the captured
 * prompt and schema, and must still check freshness and permission before acting.
 * Only explicitly transient failures can retry, within the original budget.
 */
export async function decide<V extends string | number, F = undefined>(
  input: Decision<V, F>,
): Promise<Result<V, F>> {
  const start = performance.now();
  const {
    requestId,
    options,
    allowNone = false,
    budgetMs,
    signal,
    retries = 0,
    invoke,
    decode,
  } = input;
  if (!Number.isFinite(budgetMs) || budgetMs <= 0 || budgetMs > 2_147_483_647)
    throw new RangeError('Expected a positive timer-safe budget');
  if (!Number.isSafeInteger(retries) || retries < 0)
    throw new RangeError('Expected a nonnegative safe integer retry count');
  const offered = new Map<string, V>();
  for (const {id, value} of options) {
    if (!id.trim() || offered.has(id)) throw new TypeError('Expected distinct nonblank option IDs');
    if (typeof value !== 'string' && typeof value !== 'number')
      throw new TypeError('Expected a scalar key');
    offered.set(id, value);
  }
  if (!offered.size && !allowNone) throw new TypeError('Expected at least one option');

  function bind(read: Readout<F>): Outcome<V, F> {
    if (read.kind === 'invalid') return {kind: 'invalid', why: read.why};
    const {id, fields} = read;
    if (id === null) return allowNone ? {kind: 'none', fields} : {kind: 'invalid', why: 'shape'};
    const value = offered.get(id);
    return value === undefined
      ? {kind: 'invalid', why: 'unknown-id'}
      : {kind: 'selected', id, value, fields};
  }

  return new Promise((resolve, reject) => {
    const child = new AbortController();
    let attempts = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // With no proposal this is a checkpoint. Every exit, including a local fault,
    // samples the same clock before committing. Abort can synchronously re-enter.
    function finish(proposal?: Outcome<V, F> | {kind: 'fault'; error: unknown}): boolean {
      if (done) return true;
      const elapsedMs = performance.now() - start;
      const outcome =
        elapsedMs >= budgetMs
          ? {kind: 'timeout' as const}
          : signal?.aborted
            ? {kind: 'cancelled' as const}
            : proposal;
      if (!outcome) return false;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (outcome.kind === 'timeout' || outcome.kind === 'cancelled') child.abort();
      if (outcome.kind === 'fault') reject(outcome.error);
      else resolve({...outcome, requestId, attempts, elapsedMs});
      return true;
    }

    function onAbort() {
      finish();
    }

    function arm() {
      // A timer can wake early, especially for fractional milliseconds.
      if (!finish()) timer = setTimeout(arm, Math.ceil(budgetMs - (performance.now() - start)));
    }

    async function run() {
      try {
        while (!finish()) {
          attempts++;
          // Keep observing settlement even if cancellation already answered the caller.
          const attempt = await invoke(child.signal);
          if (finish()) return;
          // Copy only contract fields, even if the adapter retained provider details.
          if (attempt.kind === 'provider') {
            const {transient, status} = attempt;
            if (transient === true && attempts <= retries) continue;
            finish({kind: 'provider', transient, ...(status === undefined ? {} : {status})});
          } else if (attempt.kind === 'body') {
            finish(bind(decode(attempt.data)));
          } else {
            finish({kind: attempt.kind});
          }
          return;
        }
      } catch (error) {
        finish({kind: 'fault', error});
      }
    }

    signal?.addEventListener('abort', onAbort, {once: true});
    arm();
    void run();
  });
}
