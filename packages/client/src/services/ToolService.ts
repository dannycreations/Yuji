import { Context, Effect, Layer, Schema } from 'effect';
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http';

import { ToolDefinition, ToolExecuteResponse } from '@yuji/client/app/Schema';
import { formatError, joinUrl } from '@yuji/client/utilities/CommonUtil';

import type { GlobalSetting, ToolExecuteItem } from '@yuji/client/app/Schema';

export interface ToolService {
  readonly fetch: (settings: GlobalSetting) => Effect.Effect<ReadonlyArray<ToolDefinition>, Error>;
  readonly execute: (requests: ToolExecuteItem[], settings: GlobalSetting) => Effect.Effect<ToolExecuteResponse, Error>;
}

export const ToolService = Context.Service<ToolService>('@services/ToolService');

const ToolListSchema = Schema.Array(ToolDefinition);

const toolApiUrl = (settings: GlobalSetting, path: string): string => joinUrl(settings.toolsUrl || settings.baseUrl, path);

const authorizedRequest = (settings: GlobalSetting) => (request: HttpClientRequest.HttpClientRequest) =>
  settings.apiKey ? request.pipe(HttpClientRequest.setHeader('Authorization', `Bearer ${settings.apiKey}`)) : request;

export const ToolServiceLive = Layer.effect(
  ToolService,
  Effect.gen(function* () {
    const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk, HttpClient.mapRequest(HttpClientRequest.acceptJson));

    return ToolService.of({
      fetch: (settings) =>
        Effect.gen(function* () {
          const request = HttpClientRequest.get(toolApiUrl(settings, '/tools')).pipe(authorizedRequest(settings));

          return yield* client.execute(request).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(ToolListSchema)));
        }).pipe(Effect.catch((e) => Effect.fail(new Error(`Fetch tools error: ${formatError(e)}`)))),
      execute: (requests, settings) =>
        Effect.gen(function* () {
          const request = yield* HttpClientRequest.post(toolApiUrl(settings, '/tools/execute')).pipe(
            authorizedRequest(settings),
            HttpClientRequest.bodyJson(requests),
          );

          return yield* client.execute(request).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(ToolExecuteResponse)));
        }).pipe(Effect.catch((e) => Effect.fail(new Error(`Tool execution error: ${formatError(e)}`)))),
    });
  }),
);
