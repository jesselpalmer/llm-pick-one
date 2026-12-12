# llm-pick-one

[![npm version](https://img.shields.io/npm/v/llm-pick-one)](https://www.npmjs.com/package/llm-pick-one)
[![Monthly npm downloads](https://img.shields.io/npm/dm/llm-pick-one)](https://www.npmjs.com/package/llm-pick-one)
[![Verify package on main](https://github.com/jesselpalmer/llm-pick-one/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/jesselpalmer/llm-pick-one/actions/workflows/check.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Let an LLM choose from options your application defines.

A JSON schema can limit which IDs the model returns. `llm-pick-one` remembers
what each ID meant when the request began. Your application decides whether
it can still act.

## Install

You can try the package from a source checkout, even before a release.
Run `npm ci` and `npm run example`. The example needs no API key.

To install a [published release](https://www.npmjs.com/package/llm-pick-one)
in your project, run

```sh
npm install llm-pick-one
```

Supports Node.js 22 (22.12 or later), 24 and 26. Includes ES modules,
CommonJS and TypeScript declarations. No runtime dependencies.

## Why check the original options?

Suppose an editor changes a draft while the model is choosing between saving
it and sending it for review. The model picks “send for review” on time.
That choice still exists, but the answer applies to the previous draft.

Give each option an ID and a local value (a string or number). `decide` checks
the returned ID against the original options and returns the corresponding
value. An unknown ID, a refusal, and a timeout each produce a distinct result.
All attempts share one deadline.

The same pattern works for suggesting a tool or routing a support ticket.
You supply the model provider.

## How it fits

```mermaid
flowchart TD
    Offer["Application supplies candidates and a time budget"] --> Choice["llm-pick-one"]
    Choice <-->|Application adapters| Provider["Model provider"]
    Choice --> Result{"Selection?"}
    Result -->|ID and captured value| Check{"Current and allowed?"}
    Result -->|Other result or error| Handle["App handles outcome"]
    Check -->|Yes| Act["App acts"]
    Check -->|No| Drop["App discards choice"]
```

The model proposes an ID. The library binds it to the original offer. The
application decides whether it can still act.

Your adapters interpret provider evidence and decode the ID. The library
shares one budget across attempts and decoding, limits retries and reports
the result. Before executing any action, including a fallback, your application
checks that the decision is current and the action is permitted and legal.

## Try it locally

After installing the package, run the scripted document workflow from
your project's root. Watch the host discard a valid choice after the
document changes and accept the same ID for a fresh request.

```sh
node node_modules/llm-pick-one/example/run.mjs
```

Save this as `choose.mjs` and run `node choose.mjs` in the consuming project.

```js
import {decide} from 'llm-pick-one';

const result = await decide({
  requestId: 'suggestion-17',
  options: [{id: 'A', value: 'request-review'}, {id: 'B', value: 'save-draft'}],
  budgetMs: 1500,
  // Scripted provider. A live adapter passes signal to its transport.
  invoke: async signal => ({kind: 'body', data: {id: 'A'}}),
  decode(data) {
    return typeof data?.id === 'string'
      ? {kind: 'read', id: data.id, fields: undefined}
      : {kind: 'invalid', why: 'shape'};
  },
});

if (result.kind === 'selected') console.log(result.value); // request-review
else throw Error(result.kind);
```

The [document example](example/README.md) includes the [TypeScript workflow](example/workflow.mts),
an optional [OpenAI adapter](example/openai.mts) and a final permission check.
The [case study](CASE-STUDY.md) shows why an on-time answer can be stale
even when the action is still allowed.

## Contract

ES modules and CommonJS expose `decide`. TypeScript also exports `Decision<V, F>`,
`Attempt`, `Readout<F>` and `Result<V, F>`. Browser support is unverified.

`decide(input)` returns a promise. It captures the configuration and callbacks
and copies each ID-to-value binding before dispatch. IDs are distinct nonblank
strings, matched exactly including case and whitespace. Values are strings or
numbers. An empty offer requires `allowNone: true`. The default is false.

Two trusted adapters translate between your provider and the selector.

- `invoke(signal)` returns a promise of an attempt. Inspect refusal and completion
  evidence before returning `{kind: 'body', data}`. Otherwise report `refused`,
  `incomplete`, or `provider` with a boolean `transient` and optional numeric
  `status`. Forward the child abort signal. Disable or account for SDK retries.
- `decode(data)` synchronously validates a body. Return
  `{kind: 'read', id, fields}` or `{kind: 'invalid', why}` for syntax or shape
  errors. Use `fields: undefined` when no metadata is needed. The core trusts
  these adapter contracts and cannot detect evidence an adapter discarded.

Every resolved result includes the correlation string `requestId`, invocation
count `attempts` (possibly zero), monotonic `elapsedMs` and a discriminating `kind`.

| Kind | Meaning and additional fields |
| --- | --- |
| `selected` | Exact offered `id`, captured `value`, decoder `fields` |
| `none` | Explicit null ID with abstention enabled, plus `fields` |
| `invalid` | `why` is `syntax`, `shape` (including disallowed null), or `unknown-id` |
| `refused`, `incomplete` | Adapter reported a refusal or unfinished generation |
| `provider` | Final provider failure with `transient` and optional `status` |
| `timeout`, `cancelled` | Budget elapsed or caller's optional `signal` aborted |

Invalid offers reject with a type error. Invalid limits reject with a range error
before dispatch. Active programming faults, including thrown decoder errors or
a rejected invocation, reject the promise. Handle these separately from resolved
outcomes. Convert expected provider failures into attempts in the adapter.

### Time and retries

`budgetMs` must be finite, positive and at most 2,147,483,647. One clock covers
setup, all attempts and decoding. `retries` is a nonnegative safe integer,
default zero. Only an explicitly transient provider result can trigger another
invocation, immediately, with the remaining budget. Account for rate limits
and billing in your policy.

After validation, each terminal check gives expiry (including equality) priority
over caller cancellation, then the proposed outcome or fault. Settlement is
final. Timeout and cancellation signal the child. Late settlements are observed
and discarded. Blocking JavaScript can delay observation. Aborting cannot force
a remote service to stop, prevent billing or reverse side effects.

### Before acting

Capture mutable request data yourself. The package does not deep-copy callback
state, provider requests or decoder fields. Treat fields as caller-owned metadata.
Keep functions, arguments and permissions server-side. Check originating state,
current permissions and legality at the write boundary, including for fallback.
Use a transaction or conditional write where needed. A correlation ID carries
no authority. Membership alone says nothing about the quality of a choice.

See [contributing and release checks](CONTRIBUTING.md).
Licensed under [MIT](LICENSE).
