# When a valid model choice goes stale

An editor asks a document assistant what to do with a draft. While the model
is responding, the editor replaces the figures. The model recommends sending
the draft for review. Its answer arrives on time, and the editor still has
permission to request a review.

Should the application send the revised draft?

The [runnable example](example/README.md) discards the first answer and lets
a fresh request decide what to do with the new revision. Both answers can
name the same action. Only the second one applies to the draft on screen.

## What the model gets to choose

The [application](example/workflow.mts) keeps the executable actions and their
arguments on the server. It offers the model the IDs the editor can use.

| ID offered to the model | Local key | What the application controls |
| --- | --- | --- |
| `assign-review` | `10` | Which draft and revision enter the editors' queue |
| `save-draft` | `20` | Which draft and revision to save |

For each request, `decide` copies the mapping from IDs to local keys before
calling the provider adapter. If the model proposes `assign-review`, the
library can return the key `10` from that offer. The model never supplies
the queue, document ID, revision, or executable function.

Why keep a mapping when the provider already supports a strict schema?
A schema can constrain the answer to a list of IDs. It cannot tell the
application what an ID meant when a particular request began, or whether
the document has changed since then.

## What happens while the model responds

The application captures the document ID, revision, and note before waiting
for the model. In the diagram, A stands for `assign-review`.

```mermaid
sequenceDiagram
    participant App as Application
    participant Choice as llm-pick-one
    participant Provider as Model provider
    Note over App: Capture v1
    App->>Choice: Offer A with budget
    Choice->>Provider: Ask via adapter
    Note over App: Now v2. A still allowed.
    Provider-->>Choice: A within budget
    Choice-->>App: A and its v1 value
    Note over App: v1 differs from v2
    Note over App: Discard the choice
```

The library returns the original binding. The application compares the
captured document ID and revision with the current draft and sees that the
revision has changed. It discards the result even though A is still allowed.
The selector's `requestId` helps trace the request. It carries no authority
to act.

Permissions can also change without an edit. The workflow checks permission
again immediately before writing. In this in-memory example, the checks and
the write are synchronous. With shared storage, enforce the same conditions
in a transaction or conditional write so another writer cannot intervene.
Apply the same rule to a fallback action.

## A deadline answers a different question

The time budget limits how long a choice remains eligible. One clock covers
all attempts and decoding. Only a provider failure that the adapter explicitly
marks as transient can trigger a retry, and the example allows zero retries.

The [optional provider adapter](example/openai.mts) checks for a refusal or an
incomplete response before passing text to the decoder. The decoder checks the
shape of the proposed ID. The library checks that ID against the original offer.
Even when every check succeeds, the draft may have changed in the meantime.

## Reproduce the race

From a clean checkout, run the scripted example. It needs no API key.

```sh
npm ci
npm run example
```

The [script](example/run.mts) holds one response pending, changes the draft,
and then releases the response. These three consecutive lines show the
difference between a stale decision, a fresh decision, and a revoked permission.

```text
selected assign-review, stale
selected assign-review, executed revision 2
selected assign-review, permission revoked
```

The fresh request matters. A system that discarded every response would
also pass a test that only checked for a missing write after an edit.

Across all six scenarios, the script records exactly two in-memory writes,
one for each revision. It also checks an unoffered ID and a provider that
never responds. These checks demonstrate when the application acts on a
choice. Evaluating whether the model suggested a useful next step requires
a separate test.
