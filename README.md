# llm-pick-one

[![npm version](https://img.shields.io/npm/v/llm-pick-one)](https://www.npmjs.com/package/llm-pick-one)
[![Monthly npm downloads](https://img.shields.io/npm/dm/llm-pick-one)](https://www.npmjs.com/package/llm-pick-one)
[![Verify package on main](https://github.com/jesselpalmer/llm-pick-one/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/jesselpalmer/llm-pick-one/actions/workflows/check.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**llm-pick-one** is a TypeScript library that helps applications safely handle
AI decisions when the available choices are predefined.

A customer writes, **“I was charged twice for the same order.”** You ask an AI
model to route the ticket to one of three teams. Your app offers Billing,
Technical Support and Sales. What happens if the model invents a Refunds team?

| Model reply | What your app gets back |
| --- | --- |
| `billing` | `kind: 'selected'`, `value: 'Billing'` |
| `refunds` | `kind: 'invalid'`, `why: 'unknown-id'` |
| `sales` | `kind: 'selected'`, `value: 'Sales'` |

That last row matters. Sales is on the list, even if Billing would be a better
fit. **The library checks whether the choice was offered.** Your app decides
whether to route the ticket or ask a person to review it.

## Install

```sh
npm install llm-pick-one
```

Supports Node.js 22 (22.12 or later), 24 and 26. Includes ES modules,
CommonJS and TypeScript declarations. No runtime dependencies.

## Try it with a support ticket

Save this as `route.mjs`. The example uses a command-line argument as the
model's reply so you can try different answers without an API key.

```js
import {decide} from 'llm-pick-one';

const reply = process.argv[2] ?? 'billing';

const result = await decide({
  requestId: 'ticket-42',
  options: [
    {id: 'billing', value: 'Billing'},
    {id: 'support', value: 'Technical Support'},
    {id: 'sales', value: 'Sales'},
  ],
  budgetMs: 2000,

  // Simulate a model returning a team ID.
  invoke: async () => ({kind: 'body', data: reply}),
  decode: id => typeof id === 'string'
    ? {kind: 'read', id, fields: undefined}
    : {kind: 'invalid', why: 'shape'},
});

if (result.kind === 'selected') {
  console.log('Suggested team:', result.value);
} else if (result.kind === 'invalid') {
  console.log('Manual review:', result.why);
} else {
  console.log('Manual review:', result.kind);
}
```

```sh
node route.mjs billing  # Suggested team: Billing
node route.mjs refunds  # Manual review: unknown-id
node route.mjs sales    # Suggested team: Sales
```

## Connect your own model

You choose the provider. Two functions connect it to `decide`.

- **`invoke(signal)`** sends the ticket and available team IDs to your model.
  Pass the abort signal to your provider so it can stop waiting on timeout.
- **`decode(data)`** reads the ID from the reply. In the example it checks
  that the reply is a string. The library then checks the ID against your list.

You can handle an unknown ID, a refusal and a timeout separately. If you
enable retries, only temporary provider failures marked `transient: true`
trigger another attempt. All attempts share one deadline.

## What if the options change?

A JSON schema can constrain the IDs a model returns. `decide` also remembers
what each ID meant when the request started. If someone reassigns the ticket
while the model is thinking, your app can discard the suggestion before it
overwrites a teammate's work.

```mermaid
flowchart TD
    Reply["Model returns a team ID"] --> Offered{"Was the ID on the original list?"}
    Offered -->|No| Invalid["Return invalid with unknown-id"]
    Offered -->|Yes| Selected["Return the original team value"]
    Selected --> Check{"Can the app still route this ticket?"}
    Check -->|Yes| Route["Route the ticket"]
    Check -->|No| Skip["Discard the suggestion"]
```

For a complete example, try the [document assistant](example/README.md).
It discards a suggestion after a draft changes and checks permissions before
acting. Run it from your project's root after installing the package.

```sh
node node_modules/llm-pick-one/example/run.mjs
```

The example runs offline by default. Explore the [TypeScript workflow](example/workflow.mts),
the optional [OpenAI adapter](example/openai.mts) or the [case study](CASE-STUDY.md).
From a source checkout, run `npm ci` and `npm run example`.

## API reference

Both ES modules and CommonJS export `decide`. TypeScript also exports
`Decision<V, F>`, `Attempt`, `Readout<F>` and `Result<V, F>`. Browser support
is unverified.

### Inputs

`decide(input)` returns a promise. Before calling your provider, it saves the
configuration and callbacks and copies each option's ID and value.

| Input | What to provide |
| --- | --- |
| `requestId` | A string you can use to match the result to the request. |
| `options` | An array of `{id, value}` pairs. IDs must be unique, nonblank strings. Case and whitespace matter. Values can be strings or numbers. |
| `budgetMs` | A positive, finite number of milliseconds, up to 2,147,483,647. |
| `invoke`, `decode` | The two functions described below. |
| `allowNone` | Set to `true` to accept a null ID or supply an empty list. Defaults to `false`. |
| `retries` | Maximum extra attempts, as a nonnegative safe integer. Defaults to `0`. |
| `signal` | An optional `AbortSignal` for cancelling the request. |

`invoke(signal)` returns a promise. Forward the signal to your provider.
Check for refusals and incomplete replies before returning `{kind: 'body', data}`.
Report those cases as `{kind: 'refused'}` or `{kind: 'incomplete'}`. For an
expected provider error, return `{kind: 'provider', transient, status}` with
a boolean `transient` and an optional numeric `status`.

`decode(data)` runs synchronously. Return `{kind: 'read', id, fields}` for a
parsed reply. Use `fields: undefined` if you have no extra data. For a malformed
reply, return `{kind: 'invalid', why}` with `why` set to `'syntax'` or `'shape'`.
The library relies on these functions to report what the provider returned.

### Results

Check `result.kind` first. Every result also includes your `requestId`, the
number of calls to `invoke` (`attempts`, possibly zero) and the time taken
(`elapsedMs`, measured with a monotonic clock).

| Kind | Meaning and additional fields |
| --- | --- |
| `selected` | The ID matched. You get the `id`, its original `value` and any `fields` from the decoder. |
| `none` | The model returned a null ID and you enabled `allowNone`. Includes `fields`. |
| `invalid` | Check `why` for `syntax`, `shape` (including a disallowed null) or `unknown-id`. |
| `refused`, `incomplete` | The model declined to answer or stopped before finishing. |
| `provider` | The provider failed. Includes `transient` and an optional `status`. |
| `timeout`, `cancelled` | The time budget ran out or the caller aborted the request. |

Invalid options reject the promise with a `TypeError`. Invalid time or retry
limits reject it with a `RangeError`. Both happen before the first provider
call. A thrown decoder error or rejected `invoke` promise can also reject
`decide`. Handle these errors separately from the results above.

### Time and retries

One clock covers setup, all attempts and decoding. Only a `provider` result
with `transient: true` can trigger a retry. Retries start immediately with
the remaining time. Account for rate limits, costs and any retries your
provider's SDK makes on its own.

After input validation, the library checks the deadline first, then
cancellation, then the result or error. A reply that arrives exactly at
the deadline counts as a timeout. Blocking JavaScript can delay these checks.

On timeout or cancellation, the library aborts the signal passed to `invoke`
and ignores late replies and errors. The remote service may still finish the
work, charge for it or perform an action.

### Before acting

Keep actions, arguments and permissions on the server. Save a copy of any
request data that might change. The library does not deep-copy callback
state, provider requests or the decoder's `fields`.

Before routing a ticket, check that it still needs routing and that the
caller can assign it to the chosen team. Apply the same checks to fallback
actions. Use a transaction or conditional write if the ticket could change
between the check and the update. A `requestId` grants no permissions.

See [contributing and release checks](CONTRIBUTING.md).
Licensed under [MIT](LICENSE).
