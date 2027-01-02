import { Settings, Terminal, User } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import {
  InstructionSection,
  OverrideSection,
  PersonalisationSection,
  SectionWrapper,
  SettingField,
  SettingItem,
} from '@yuji/client/components/setting/SettingSection';
import { SwitchInput, TextInput } from '@yuji/client/components/shared/InputArea';
import { SettingModal } from '@yuji/client/components/shared/modal/SettingModal';
import { useChatAction, useStore, useStoreAction } from '@yuji/client/hooks/useStore';

import type { FC } from 'react';
import type { Instruction, Mode, Personalisation, ThreadHeader } from '@yuji/client/app/Schema';
import type { SettingTabItem } from '@yuji/client/components/shared/modal/SettingModal';

interface ThreadSettingModalProps {
  readonly threadId: string;
  readonly onClose: () => void;
}

type ThreadSettingTab = 'general' | 'instruction' | 'persona';

const THREAD_SETTING_TABS: ReadonlyArray<SettingTabItem<ThreadSettingTab>> = [
  { icon: Settings, id: 'general', label: 'General' },
  { icon: Terminal, id: 'instruction', label: 'Instruction' },
  { icon: User, id: 'persona', label: 'Personalization' },
];

export const ThreadSettingModal: FC<ThreadSettingModalProps> = ({ threadId, onClose }) => {
  const activeThread = useStore((s) => s.activeThread);
  const availableTools = useStore((s) => s.availableTools);
  const [localHeader, setLocalHeader] = useState<ThreadHeader | null>(null);

  const hasTools = availableTools.length > 0;

  const onUpdateThreadHeader = useChatAction((c, tid: string, f: (header: ThreadHeader, now: number) => ThreadHeader) =>
    c.updateThreadHeader(tid, f),
  );
  const getThreadHeader = useStoreAction((s, id: string) => s.getThreadHeader(id));

  const updateTargetHeader = useCallback(
    (targetId: string, f: (h: ThreadHeader, now: number) => ThreadHeader) => {
      onUpdateThreadHeader(targetId, f);
      setLocalHeader((prev) => (prev && prev.id === targetId ? f(prev, Date.now()) : prev));
    },
    [onUpdateThreadHeader],
  );

  const [activeTab, setActiveTab] = useState<ThreadSettingTab>('general');

  useEffect(() => {
    if (activeThread?.id === threadId) {
      setLocalHeader(null);
      return;
    }

    let cancelled = false;
    getThreadHeader(threadId).then((header) => {
      if (!cancelled && header) {
        setLocalHeader(header);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [threadId, activeThread?.id, getThreadHeader]);

  const thread = activeThread?.id === threadId ? activeThread : localHeader;
  if (!thread) return null;

  const patchHeader = (f: (h: ThreadHeader) => ThreadHeader) => updateTargetHeader(threadId, (h) => f(h));

  const handleGeneral = (updates: Partial<ThreadHeader['general']>) => patchHeader((h) => ({ ...h, general: { ...h.general, ...updates } }));

  const patchInstruction = (updates: Partial<Instruction>) => patchHeader((h) => ({ ...h, instruction: { ...h.instruction, ...updates } }));

  const patchPersonalisation = (updates: Partial<Personalisation>) =>
    patchHeader((h) => ({ ...h, personalisation: { ...h.personalisation, ...updates } }));

  const handleModeChange = (mode: Mode) => patchHeader((h) => ({ ...h, mode }));

  const renderContent = () => {
    switch (activeTab) {
      case 'general':
        return (
          <SectionWrapper className="space-y-3">
            <SettingField label="Chat Title">
              <TextInput
                value={thread.title}
                onChange={(e) => patchHeader((h) => ({ ...h, title: e.target.value }))}
                placeholder="Enter chat title..."
              />
            </SettingField>

            <SettingItem
              label="Agentic Mode"
              description={hasTools ? 'Enable autonomous task execution with tools.' : 'No tools available.'}
              className="panel-section-group pt-2"
            >
              <SwitchInput
                checked={thread.mode === 'agent'}
                onChange={(checked) => handleModeChange(checked ? 'agent' : 'chat')}
                disabled={!hasTools && thread.mode !== 'agent'}
              />
            </SettingItem>

            <SettingItem label="Override Instruction" description="Ignore global system prompt." className="panel-section-group pt-2">
              <SwitchInput checked={!!thread.general.overrideInstruction} onChange={(checked) => handleGeneral({ overrideInstruction: checked })} />
            </SettingItem>

            <SettingItem label="Override Personalization" description="Ignore global user persona." className="panel-section-group pt-2">
              <SwitchInput
                checked={!!thread.general.overridePersonalisation}
                onChange={(checked) => handleGeneral({ overridePersonalisation: checked })}
              />
            </SettingItem>
          </SectionWrapper>
        );

      case 'instruction':
        return (
          <SectionWrapper>
            <OverrideSection
              description="Instruction is following global settings."
              checked={!!thread.general.overrideInstruction}
              onEnable={() => handleGeneral({ overrideInstruction: true })}
            >
              <InstructionSection
                instruction={thread.instruction}
                onChange={patchInstruction}
                footer="This will completely replace the global system prompt."
              />
            </OverrideSection>
          </SectionWrapper>
        );

      case 'persona':
        return (
          <SectionWrapper>
            <OverrideSection
              description="Personalization is following global settings."
              checked={!!thread.general.overridePersonalisation}
              onEnable={() => handleGeneral({ overridePersonalisation: true })}
            >
              <PersonalisationSection personalisation={thread.personalisation} onChange={patchPersonalisation} />
            </OverrideSection>
          </SectionWrapper>
        );
    }
  };

  return (
    <SettingModal tabs={THREAD_SETTING_TABS} activeTab={activeTab} onTabChange={setActiveTab} onClose={onClose}>
      {renderContent()}
    </SettingModal>
  );
};
