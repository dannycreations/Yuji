import { useVirtualizer } from '@tanstack/react-virtual';
import { cn } from 'cn';
import { Archive, Bot, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pin, Settings, SquarePen, Trash2, User } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { MODE_LIST } from '@yuji/client/app/Constant';
import { ThreadSettingModal } from '@yuji/client/components/setting/ThreadSettingModal';
import { Dropdown, DropdownItem } from '@yuji/client/components/shared/Dropdown';
import { ButtonInput, SearchInput } from '@yuji/client/components/shared/InputArea';
import { ModePicker } from '@yuji/client/components/shared/PickerArea';
import { getFlattenedThreads, sortThreadsByDate } from '@yuji/client/helpers/ThreadHelper';
import { useChatAction, useStore, useStoreAction } from '@yuji/client/hooks/useStore';
import { getFirstChar } from '@yuji/client/utilities/CommonUtil';

import type { FC } from 'react';
import type { ConfirmOptions, Mode } from '@yuji/client/app/Schema';

const MODE_ICON_MAP = Object.fromEntries(MODE_LIST.map((m) => [m.id, m.icon])) as Record<Mode, (typeof MODE_LIST)[number]['icon']>;

export const Sidebar: FC = () => {
  const threads = useStore((s) => s.threads);
  const userName = useStore((s) => s.settings.personalisation.userName);
  const activeThreadId = useStore((s) => s.activeThreadId);
  const pinnedThreadIds = useStore((s) => s.pinnedThreadIds);
  const isSidebarOpen = useStore((s) => s.isSidebarOpen);
  const backgroundThreadIds = useStore((s) => s.backgroundThreadIds);

  const setActiveThread = useStoreAction((s, id: string | null) => s.setActiveThread(id));
  const loadMoreThreads = useStoreAction((s) => s.loadMoreThreads());
  const searchThreads = useStoreAction((s, query: string) => s.searchThreads(query));
  const toggleSidebar = useStoreAction((s) => s.toggle('isSidebarOpen'));
  const toggleSetting = useStoreAction((s) => s.toggle('isSettingOpen'));
  const showConfirm = useStoreAction((s, config: ConfirmOptions) => s.setConfirm(config));

  const onCreateThread = useChatAction((c, mode?: Mode) => c.createThread(mode));
  const onDeleteThreads = useChatAction((c, id: string) => c.deleteThreads(id));

  const handleTogglePin = useStoreAction((s, id: string) => s.togglePin(id));
  const handleToggleArchive = useStoreAction((s, id: string) => s.toggleArchive(id));

  const [showModePicker, setShowModePicker] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  const handleModeSelect = (mode: Mode) => {
    setShowModePicker(false);
    onCreateThread(mode);
  };

  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [settingsOpenId, setSettingsOpenId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!searchQuery.trim()) {
      return;
    }
    searchThreads(searchQuery);
  }, [searchQuery, searchThreads]);

  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [isScrolling, setIsScrolling] = useState(false);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  const pinnedSet = useMemo(() => new Set(pinnedThreadIds), [pinnedThreadIds]);
  const backgroundSet = useMemo(() => new Set(backgroundThreadIds), [backgroundThreadIds]);

  const flattenedThreads = useMemo(() => {
    const sorted = sortThreadsByDate(Object.values(threads));
    return getFlattenedThreads(sorted, searchQuery, pinnedThreadIds);
  }, [threads, searchQuery, pinnedThreadIds]);

  const virtualizer = useVirtualizer({
    count: flattenedThreads.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 44,
    getItemKey: (index) => {
      const item = flattenedThreads[index];
      if (!item) return `empty-${index}`;
      return item.type === 'label' ? `label-${item.label}` : item.thread.id;
    },
    overscan: 5,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const lastRenderedIndex = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1].index : -1;

  useEffect(() => {
    if (lastRenderedIndex < 0 || lastRenderedIndex !== flattenedThreads.length - 1) {
      return;
    }

    loadMoreThreads();
  }, [lastRenderedIndex, flattenedThreads.length, loadMoreThreads]);

  const menuThreadMetadata = menuOpenId ? threads[menuOpenId] : null;

  return (
    <>
      {!isSidebarOpen && (
        <div className="fixed top-[10px] left-3 z-header">
          <ButtonInput onClick={toggleSidebar} title="Open Sidebar" className="bg-background/80 border border-separator/50 h-9 w-9 p-0! flex-center">
            <PanelLeftOpen size={20} />
          </ButtonInput>
        </div>
      )}
      <div className={cn('sidebar-container', !isSidebarOpen && 'hidden')}>
        <div className="sidebar-header relative">
          <ButtonInput onClick={toggleSidebar} className="z-chat-input h-9 w-9 p-0! flex-center" title="Close Sidebar">
            <PanelLeftClose size={20} />
          </ButtonInput>

          <div className="abs-center pointer-events-none">
            <ButtonInput variant="logo" onClick={() => setActiveThread(null)}>
              <Bot size={20} className="text-primary" />
              <div className="header-title">Yuji</div>
            </ButtonInput>
          </div>

          <div className="relative" ref={pickerRef}>
            <ButtonInput onClick={() => setShowModePicker(!showModePicker)} className="z-chat-input" title="New Chat">
              <SquarePen size={20} />
            </ButtonInput>

            <ModePicker
              isOpen={showModePicker}
              triggerRef={pickerRef}
              ignoreRef={pickerRef}
              className="left-auto right-0 origin-top-right"
              onSelect={handleModeSelect}
              onClose={() => setShowModePicker(false)}
            />
          </div>
        </div>

        <div className="px-2 mb-2">
          <SearchInput
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            debounceMs={150}
            placeholder="Search threads..."
            className="input-sm bg-surface/50! border-transparent! focus:border-line/30! focus:bg-surface!"
          />
        </div>

        <div
          className={cn('sidebar-content scrollbar-autohide', isScrolling && 'scrolling')}
          ref={scrollContainerRef}
          onScroll={() => {
            setIsScrolling(true);
            if (scrollTimerRef.current !== null) {
              window.clearTimeout(scrollTimerRef.current);
            }
            scrollTimerRef.current = window.setTimeout(() => {
              setIsScrolling(false);
              scrollTimerRef.current = null;
            }, 1500);
          }}
        >
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${virtualItems[0]?.start ?? 0}px)`,
              }}
            >
              {virtualItems.map((virtualRow) => {
                const item = flattenedThreads[virtualRow.index];
                if (!item) return null;

                if (item.type === 'label') {
                  return (
                    <h3 key={virtualRow.key} ref={virtualizer.measureElement} data-index={virtualRow.index} className="label-caps p-2">
                      {item.label}
                    </h3>
                  );
                }

                const { thread } = item;
                const ModeIcon = MODE_ICON_MAP[thread.mode];
                const isBackground = backgroundSet.has(thread.id);
                const isPinned = pinnedSet.has(thread.id);
                const isMenuOpen = menuOpenId === thread.id;

                return (
                  <div
                    key={virtualRow.key}
                    ref={virtualizer.measureElement}
                    data-index={virtualRow.index}
                    className={cn('sidebar-thread-item group', activeThreadId === thread.id && 'sidebar-thread-item-active')}
                    onClick={() => setActiveThread(thread.id)}
                  >
                    <div className="sidebar-thread-title flex items-center gap-2">
                      {ModeIcon && <ModeIcon size={14} className="text-text-tertiary flex-shrink-0" />}
                      <span className="block truncate">{thread.title}</span>
                    </div>

                    <div className="sidebar-thread-indicator-wrapper">
                      {isBackground && (
                        <div className={cn('flex items-center transition-opacity', isMenuOpen ? 'opacity-0' : 'group-hover:opacity-0')}>
                          <div className="sidebar-activity-indicator" />
                        </div>
                      )}

                      {!isBackground && isPinned && (
                        <div
                          className={cn(
                            'flex items-center text-text-tertiary transition-opacity',
                            isMenuOpen ? 'opacity-0' : 'group-hover:opacity-0',
                          )}
                        >
                          <Pin size={16} className="rotate-45" />
                        </div>
                      )}
                      <ButtonInput
                        ref={isMenuOpen ? menuTriggerRef : null}
                        className={cn('sidebar-thread-action-btn', isMenuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')}
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuOpenId(isMenuOpen ? null : thread.id);
                        }}
                      >
                        <MoreHorizontal size={16} />
                      </ButtonInput>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="sidebar-footer">
          <ButtonInput variant="sidebar" onClick={toggleSetting}>
            <div className="avatar-sm">{getFirstChar(userName) || <User size={12} />}</div>
            <div className="flex-1 text-left min-w-0">
              <div className="text-sm font-medium truncate">{userName || 'User'}</div>
            </div>
            <div className="text-text-tertiary flex items-center">
              <Settings size={16} />
            </div>
          </ButtonInput>
        </div>
        {settingsOpenId && <ThreadSettingModal threadId={settingsOpenId} onClose={() => setSettingsOpenId(null)} />}

        {menuOpenId && menuThreadMetadata && (
          <Dropdown isOpen={true} triggerRef={menuTriggerRef} onClose={() => setMenuOpenId(null)}>
            <DropdownItem
              icon={Pin}
              iconClassName={cn(pinnedSet.has(menuOpenId) && 'rotate-45')}
              label={pinnedSet.has(menuOpenId) ? 'Unpin' : 'Pin'}
              onClick={() => {
                setMenuOpenId(null);
                handleTogglePin(menuOpenId);
              }}
            />
            <DropdownItem
              icon={Archive}
              label="Archive"
              onClick={() => {
                setMenuOpenId(null);
                handleToggleArchive(menuOpenId);
              }}
            />
            <DropdownItem
              icon={Settings}
              label="Settings"
              onClick={() => {
                setMenuOpenId(null);
                setSettingsOpenId(menuOpenId);
              }}
            />
            <DropdownItem
              icon={Trash2}
              label="Delete"
              variant="danger"
              onClick={() => {
                setMenuOpenId(null);
                showConfirm({
                  title: 'Delete chat?',
                  message: `This will delete **${menuThreadMetadata.title}** permanently.`,
                  confirmLabel: 'Delete',
                  onConfirm: () => onDeleteThreads(menuOpenId),
                  variant: 'danger',
                });
              }}
            />
          </Dropdown>
        )}
      </div>
    </>
  );
};
