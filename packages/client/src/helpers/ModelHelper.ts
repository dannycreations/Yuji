import { toTitleCase } from '@yuji/client/utilities/CommonUtil';

import type { Model } from '@yuji/client/app/Schema';

const byNameAsc = (a: Model, b: Model): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export const getFilteredModels = (
  availableModels: readonly Model[],
  disabledModels: readonly string[],
  search: string,
  options: { includeDisabled?: boolean } = {},
): Model[] => {
  const { includeDisabled = false } = options;
  const query = search.trim().toLowerCase();
  const disabledSet = disabledModels.length > 0 ? new Set(disabledModels) : null;

  const enabled: Model[] = [];
  const disabled: Model[] = [];

  for (let i = 0; i < availableModels.length; i++) {
    const m = availableModels[i];
    const isDisabled = disabledSet?.has(m.id) ?? false;
    if (isDisabled && !includeDisabled) {
      continue;
    }

    const matchesQuery = !query || m.name.toLowerCase().includes(query) || m.id.toLowerCase().includes(query);
    if (!matchesQuery) {
      continue;
    }

    if (isDisabled) {
      disabled.push(m);
    } else {
      enabled.push(m);
    }
  }

  enabled.sort(byNameAsc);
  if (disabled.length === 0) {
    return enabled;
  }

  disabled.sort(byNameAsc);
  return enabled.concat(disabled);
};

export const getModelId = (model: string, disabledModels: readonly string[], availableModels: readonly Model[]): string => {
  const disabledSet = disabledModels.length > 0 ? new Set(disabledModels) : null;
  let firstActiveId = '';

  for (let i = 0; i < availableModels.length; i++) {
    const m = availableModels[i];
    if (!disabledSet?.has(m.id)) {
      if (!firstActiveId) {
        firstActiveId = m.id;
      }

      if (m.id === model) {
        return m.id;
      }
    }
  }

  return firstActiveId;
};

export const getCurrentModelId = (
  threadModel: string | undefined,
  settingsModel: string,
  disabledModels: readonly string[],
  availableModels: readonly Model[],
): string => {
  if (threadModel && !disabledModels.includes(threadModel)) {
    return threadModel;
  }
  return getModelId(settingsModel, disabledModels, availableModels);
};

export const getModelName = (availableModels: readonly Model[], modelId: string): string => {
  for (const m of availableModels) {
    if (m.id === modelId) {
      return toTitleCase(m.name);
    }
  }
  return 'Yuji';
};
