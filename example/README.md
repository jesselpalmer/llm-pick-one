# A document assistant that can lose permission

The package includes the TypeScript source and the JavaScript that Node runs.
If you installed the package with npm, run the example from your project's root.

```sh
node node_modules/llm-pick-one/example/run.mjs
```

From a source checkout, run these commands to build, pack and test the example
in a temporary project.

```sh
npm ci
npm run example
```

The default provider is scripted, even with a key in your environment. It uses
no network and checks each result. Look for these lines in the output.

```text
Scripted provider. No network calls.
selected assign-review, executed revision 1
invalid unknown-id
timeout
selected assign-review, stale
selected assign-review, executed revision 2
selected assign-review, permission revoked
```

Read [the workflow](workflow.mts) alongside [the script](run.mts). The model
can suggest a label. Only the host knows which draft, revision and review queue
to use. An edit advances the revision while a reply is pending. The application
discards the answer for the old revision and accepts a fresh one. Permission can
also change without an edit. Only two writes reach the in-memory event list.

In a shared service, make the permission check, revision check and write one
atomic operation against current state. A separate read followed by an
unconditional write would reopen the race.

## Optional live request

This path can incur charges. Supply `OPENAI_API_KEY` through your environment
or secret manager. After `npm ci` and `npm run build`, explicitly opt in from the repository root.

```sh
node example/run.mjs --live
```

This sends the synthetic note and permitted labels to OpenAI. Actions remain
local. The [adapter](openai.mts) uses Node's built-in fetch with
[Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create),
[GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini)
and a strict [JSON schema](https://developers.openai.com/api/docs/guides/structured-outputs).
It requests `store: false`. Check your provider's retention policy before
adapting this to real documents.

Refusal wins even if text looks usable. Only a single completed assistant
answer with a normal stop reaches the decoder. The adapter marks only HTTP
503 as transient. The live example uses zero retries and a 30-second decision
budget. Transport failures and unreadable HTTP JSON reject the call. The
service can continue work after local timeout.

The mock tests in the source checkout (`example/workflow.test.mts`) exercise
the request, response handling, retry policy and cancellation. The live
service path remains unverified.
