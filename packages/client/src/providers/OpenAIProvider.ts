import { Effect, Filter, Layer, Option, Schema, Stream } from 'effect';
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http';

import { LLMProviderError } from '@yuji/client/app/Error';
import { LLMProvider } from '@yuji/client/providers/LLMProvider';

import type { Attachment, GlobalSetting, ThreadMessage, ToolCall } from '@yuji/client/app/Schema';
import type { LLMStreamEvent } from '@yuji/client/providers/LLMProvider';

interface OpenAIMessage {
  readonly role: string;
  readonly content: string | OpenAIContent[] | null;
  readonly tool_calls?: ReadonlyArray<ToolCall>;
  readonly tool_call_id?: string;
}

type OpenAIContent =
  | {
      readonly type: 'text';
      readonly text: string;
    }
  | {
      readonly type: 'image_url';
      readonly image_url: { readonly url: string };
    };

const createApiMessages = (messages: readonly ThreadMessage[], systemPrompt: string): OpenAIMessage[] => {
  const result: OpenAIMessage[] = [{ role: 'system', content: systemPrompt }];
  for (let i = 0, len = messages.length; i < len; i++) {
    const m = messages[i];

    if (m.role === 'tool' || m.toolCallId) {
      result.push({
        role: 'tool',
        content: m.content,
        tool_call_id: m.toolCallId,
      });

      continue;
    }

    if (m.toolCalls && m.toolCalls.length > 0) {
      result.push({
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls,
      });

      continue;
    }

    if (!m.attachments || m.attachments.length === 0) {
      result.push({ role: m.role, content: m.content });

      continue;
    }

    const textContent: OpenAIContent = { type: 'text', text: m.content || ' ' };
    const attachmentContents = m.attachments.map((att: Attachment): OpenAIContent => {
      switch (att.type) {
        case 'image':
          return {
            type: 'image_url',
            image_url: { url: att.url },
          };
      }
    });

    result.push({
      role: m.role,
      content: [textContent, ...attachmentContents],
    });
  }
  return result;
};

const authorizedJsonRequest = (settings: GlobalSetting) => (request: HttpClientRequest.HttpClientRequest) => {
  const withJson = request.pipe(HttpClientRequest.setHeader('Content-Type', 'application/json'));
  return settings.apiKey ? withJson.pipe(HttpClientRequest.setHeader('Authorization', `Bearer ${settings.apiKey}`)) : withJson;
};

const ensureOk = (response: HttpClientResponse.HttpClientResponse) =>
  response.status < 200 || response.status >= 300
    ? response.text.pipe(
        Effect.orElseSucceed(() => 'Unknown API Error'),
        Effect.flatMap((errorText) => Effect.fail(new LLMProviderError({ message: `API Error ${response.status}: ${errorText}` }))),
      )
    : Effect.succeed(response);

export const OpenAIProviderLive = Layer.effect(
  LLMProvider,
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;

    return LLMProvider.of({
      fetchModels: (settings) =>
        HttpClientRequest.get(`${settings.baseUrl}/models`).pipe(
          authorizedJsonRequest(settings),
          (req) => client.execute(req),
          Effect.mapError((e) => new LLMProviderError({ message: 'Failed to connect to LLM API', cause: e })),
          Effect.flatMap(ensureOk),
          Effect.flatMap((response) =>
            HttpClientResponse.schemaBodyJson(Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String })) }))(response).pipe(
              Effect.mapError((e) => new LLMProviderError({ message: 'Failed to parse models response', cause: e })),
            ),
          ),
        ),

      streamCompletion: (messages, settings, config, systemPrompt) => {
        const body = {
          model: config.model,
          messages: createApiMessages(messages, systemPrompt),
          temperature: config.temperature,
          stream: true,
          ...(config.tools && config.tools.length > 0 ? { tools: config.tools } : {}),
        };

        return HttpClientRequest.post(`${settings.baseUrl}/chat/completions`).pipe(
          authorizedJsonRequest(settings),
          HttpClientRequest.bodyJson(body),
          Effect.mapError((e) => new LLMProviderError({ message: 'Failed to prepare request', cause: e })),
          Effect.flatMap((req) =>
            client.execute(req).pipe(
              Effect.mapError((e) => new LLMProviderError({ message: 'Failed to connect to LLM API', cause: e })),
              Effect.flatMap(ensureOk),
              Effect.map((response) =>
                response.stream.pipe(
                  Stream.mapError((e) => new LLMProviderError({ message: 'Stream error', cause: e })),
                  (s) => Stream.decodeText(s, { encoding: 'utf-8' }),
                  Stream.splitLines,
                  Stream.filterMap(
                    Filter.fromPredicateOption((line) => {
                      const trimmed = line.trim();
                      if (trimmed === '' || trimmed === 'data: [DONE]') {
                        return Option.none();
                      }

                      if (!trimmed.startsWith('data: ')) {
                        return Option.none();
                      }

                      try {
                        const data = JSON.parse(trimmed.slice(6));
                        const delta = data.choices?.[0]?.delta;

                        if (!delta) {
                          return Option.none();
                        }

                        const token = delta.content || '';
                        const reasoning = delta.reasoning_content || '';
                        const toolCalls = delta.tool_calls;

                        if (toolCalls) {
                          return Option.some<LLMStreamEvent>({ _tag: 'ToolCallDeltas', deltas: toolCalls });
                        }

                        if (reasoning) {
                          return Option.some<LLMStreamEvent>({ _tag: 'Text', content: ` <reasoning>${reasoning}</reasoning> ` });
                        }

                        if (token) {
                          return Option.some<LLMStreamEvent>({ _tag: 'Text', content: token });
                        }

                        return Option.none();
                      } catch {
                        return Option.none();
                      }
                    }),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    });
  }),
);
