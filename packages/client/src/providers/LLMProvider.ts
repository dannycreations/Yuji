import { Context, Effect, Stream } from 'effect';

import { DEFAULT_GUIDE_PROMPT } from '@yuji/client/app/Constant';
import { LLMProviderError } from '@yuji/client/app/Error';

import type { GlobalSetting, ThreadHeader, ThreadMessage, ToolCall, ToolDefinition } from '@yuji/client/app/Schema';

export const synthesizeSystemPrompt = (settings: GlobalSetting, thread: ThreadHeader): string => {
  const instruction = thread.general.overrideInstruction ? thread.instruction.systemPrompt : settings.instruction.systemPrompt;
  const personalisation = thread.general.overridePersonalisation ? thread.personalisation : settings.personalisation;

  const { userName, userOccupation, assistantTraits, additionalContext } = personalisation;
  const personalisationLines: string[] = [];

  if (userName) personalisationLines.push(`- The user's name is ${userName}.`);
  if (userOccupation.length) personalisationLines.push(`- The user acts as ${userOccupation.join(', ')}.`);
  if (assistantTraits.length) personalisationLines.push(`- You should act ${assistantTraits.join(', ')}.`);
  if (additionalContext) personalisationLines.push(`- Additional context: ${additionalContext}`);

  const base = `${instruction}\n\n${DEFAULT_GUIDE_PROMPT}`;
  if (personalisationLines.length === 0) {
    return base.trim();
  }

  return `${base}\n\n## Personalisation\n\n${personalisationLines.join('\n')}`.trim();
};

interface LLMModel {
  readonly id: string;
}

export interface ToolCallDelta {
  readonly index?: number;
  readonly id?: string;
  readonly function?: { readonly name?: string; readonly arguments?: string };
}

export type LLMStreamEvent =
  { readonly _tag: 'Text'; readonly content: string } | { readonly _tag: 'ToolCallDeltas'; readonly deltas: ReadonlyArray<ToolCallDelta> };

export const accumulateToolCallDeltas = (calls: ToolCall[], deltas: ReadonlyArray<ToolCallDelta>): ToolCall[] => {
  for (const delta of deltas) {
    if (delta.index === undefined) {
      continue;
    }

    const current = calls[delta.index];

    if (!current) {
      calls[delta.index] = {
        id: delta.id ?? '',
        type: 'function',
        function: { name: delta.function?.name ?? '', arguments: delta.function?.arguments ?? '' },
      };

      continue;
    }

    calls[delta.index] = {
      ...current,
      id: delta.id ?? current.id,
      function: {
        name: current.function.name + (delta.function?.name ?? ''),
        arguments: current.function.arguments + (delta.function?.arguments ?? ''),
      },
    };
  }

  return calls;
};

export interface LLMProvider {
  readonly fetchModels: (settings: GlobalSetting) => Effect.Effect<{ readonly data: readonly LLMModel[] }, LLMProviderError>;
  readonly streamCompletion: (
    messages: ReadonlyArray<ThreadMessage>,
    settings: GlobalSetting,
    config: {
      readonly model: string;
      readonly temperature: number;
      readonly tools?: ReadonlyArray<ToolDefinition>;
    },
    systemPrompt: string,
  ) => Effect.Effect<Stream.Stream<LLMStreamEvent, LLMProviderError>, LLMProviderError>;
}

export const LLMProvider = Context.Service<LLMProvider>('@providers/LLMProvider');
