import { Context, Effect, Layer } from 'effect';
import { HttpClient, HttpClientRequest } from 'effect/http';

import { formatError } from '@yuji/client/utilities/CommonUtil';

import type { GlobalSetting, ToolDefinition, ToolExecuteItem, ToolExecuteResponse } from '@yuji/client/app/Schema';

export interface ToolService {
  readonly fetch: (settings: GlobalSetting) => Effect.Effect<ReadonlyArray<ToolDefinition>, Error>;
  readonly execute: (requests: ToolExecuteItem[], settings: GlobalSetting) => Effect.Effect<ToolExecuteResponse, Error>;
}

export const ToolService = Context.Service<ToolService>('@services/ToolService');

const toolApiUrl = (settings: GlobalSetting, path: string): string => `${settings.toolsUrl || settings.baseUrl}${path}`;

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

          const response = yield* client.execute(request).pipe(Effect.flatMap((res) => res.json));
          return response as ToolDefinition[];
        }).pipe(Effect.catch((e) => Effect.fail(new Error(`Fetch tools error: ${formatError(e)}`)))),
      execute: (requests, settings) =>
        Effect.gen(function* () {
          const request = yield* HttpClientRequest.post(toolApiUrl(settings, '/tools/execute')).pipe(
            authorizedRequest(settings),
            HttpClientRequest.bodyJson(requests),
          );

          const response = yield* client.execute(request).pipe(Effect.flatMap((res) => res.json));
          return response as ToolExecuteResponse;
        }).pipe(Effect.catch((e) => Effect.fail(new Error(`Tool execution error: ${formatError(e)}`)))),
    });
  }),
);
