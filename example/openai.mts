import type {Provider} from './workflow.mts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// One non-streaming Chat Completions request per invocation. The host decides
// whether a transient response warrants another attempt.
export function openAI(apiKey: string | undefined, send: typeof fetch = fetch): Provider {
  if (!apiKey?.trim()) throw new Error('Set OPENAI_API_KEY for --live');
  return async ({note, ids}, signal) => {
    const body = JSON.stringify({
      model: 'gpt-4.1-mini',
      store: false,
      messages: [
        {role: 'system', content: 'Choose the best next document action. Return its ID as JSON.'},
        {role: 'user', content: note},
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'next_action',
          strict: true,
          schema: {
            type: 'object',
            properties: {id: {type: 'string', enum: ids}},
            required: ['id'],
            additionalProperties: false,
          },
        },
      },
    });
    const response = await send('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      headers: {Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json'},
      body,
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return {kind: 'provider', status: response.status, transient: response.status === 503};
    }

    const envelope: unknown = await response.json();
    if (!isRecord(envelope)) return {kind: 'incomplete'};
    const {choices} = envelope;
    if (!Array.isArray(choices) || choices.length !== 1) return {kind: 'incomplete'};
    const choice: unknown = choices[0];
    if (!isRecord(choice) || !isRecord(choice.message)) return {kind: 'incomplete'};
    const {message} = choice;
    if (typeof message.refusal === 'string') return {kind: 'refused'};
    if (choice.finish_reason !== 'stop' || message.role !== 'assistant' ||
        message.refusal != null || message.tool_calls != null || message.function_call != null ||
        typeof message.content !== 'string') return {kind: 'incomplete'};
    return {kind: 'body', data: message.content};
  };
}
