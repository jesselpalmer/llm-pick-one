import {decide, type Attempt, type Readout} from 'llm-pick-one';

type ActionId = 'assign-review' | 'save-draft';
type DraftEvent =
  | {task: 'review'; id: string; revision: number; queue: string}
  | {task: 'save'; id: string; revision: number};

interface Draft {
  id: string;
  revision: number;
  note: string;
  permissions: Set<ActionId>;
  events: DraftEvent[];
}

export type Provider = (
  input: {note: string; ids: readonly string[]},
  signal: AbortSignal,
) => Promise<Attempt>;

export function decode(text: unknown): Readout<undefined> {
  if (typeof text !== 'string') return {kind: 'invalid', why: 'shape'};
  let proposal: unknown;
  try {
    proposal = JSON.parse(text);
  } catch {
    return {kind: 'invalid', why: 'syntax'};
  }
  if (typeof proposal !== 'object' || proposal === null || !('id' in proposal) ||
      typeof proposal.id !== 'string' || Object.keys(proposal).length !== 1)
    return {kind: 'invalid', why: 'shape'};
  return {kind: 'read', id: proposal.id, fields: undefined};
}

export function newDocument(): Draft {
  return {
    id: 'draft-7',
    revision: 1,
    note: 'The figures need a second reader before publication.',
    permissions: new Set(['assign-review', 'save-draft']),
    events: [],
  };
}

export async function assist(doc: Draft, provider: Provider, budgetMs = 10_000): Promise<string> {
  // Revisions increase on every edit. Capture arguments before yielding to the provider.
  const {id, revision, note} = doc;
  const actions = new Map<number, {id: ActionId; run: () => void}>([
    [10, {
      id: 'assign-review',
      run: () => doc.events.push({task: 'review', id, revision, queue: 'editors'}),
    }],
    [20, {
      id: 'save-draft',
      run: () => doc.events.push({task: 'save', id, revision}),
    }],
  ]);
  const options = Array.from(actions, ([value, action]) => ({id: action.id, value}))
    .filter(option => doc.permissions.has(option.id));
  if (!options.length) return 'no permitted actions';
  const ids = options.map(option => option.id);
  const result = await decide({
    requestId: crypto.randomUUID(),
    options,
    budgetMs,
    retries: 0,
    invoke: signal => provider({note, ids}, signal),
    decode,
  });
  if (result.kind === 'invalid') return 'invalid ' + result.why;
  if (result.kind !== 'selected') return result.kind;

  // This check and the write are synchronous here. With shared storage, check and
  // write atomically against the authoritative revision and permissions.
  const action = actions.get(result.value);
  if (!action) throw new Error('Missing action for the selected key');
  const selected = 'selected ' + action.id;
  if (doc.id !== id || doc.revision !== revision) return selected + ', stale';
  if (!doc.permissions.has(action.id)) return selected + ', permission revoked';
  action.run();
  return selected + ', executed revision ' + revision;
}
