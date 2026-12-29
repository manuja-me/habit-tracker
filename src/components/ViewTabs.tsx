'use client';

import React, { useRef, useState } from 'react';
import {
  CheckSquare,
  Calendar,
  PenLine,
  Activity,
  BarChart2,
  FolderKanban,
  MoreHorizontal,
  Check,
} from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import {
  getNextViewTab,
  getVisibleViewTabIds,
  getViewTabId,
  getViewTabPanelId,
  type ActiveTab,
} from '../lib/utils/viewTabs';

export { getViewTabId, getViewTabPanelId, type ActiveTab };

interface ViewTabsProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  hidePlannerTab?: boolean;
}

interface TabDef {
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}

export function ViewTabs({ activeTab, onTabChange, hidePlannerTab = false }: ViewTabsProps) {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const tabRefs = useRef<Partial<Record<ActiveTab, HTMLButtonElement | null>>>({});

  const primaryTabs: TabDef[] = [
    { id: 'today', label: 'Today', icon: CheckSquare },
    { id: 'week', label: 'Week', icon: Calendar },
    { id: 'planner', label: 'Planner', icon: PenLine },
    { id: 'projects', label: 'Projects', icon: FolderKanban },
  ];

  const secondaryTabs: TabDef[] = [
    { id: 'heatmap', label: 'Heatmap', icon: Activity },
    { id: 'analytics', label: 'Stats', icon: BarChart2 },
  ];

  const allTabs = [...primaryTabs, ...secondaryTabs];
  const desktopTabs = hidePlannerTab ? allTabs.filter((tab) => tab.id !== 'planner') : allTabs;
  const visibleDesktopTabIds = getVisibleViewTabIds(hidePlannerTab);
  const isSecondaryActive = secondaryTabs.some((t) => t.id === activeTab);

  const handleDesktopTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentTab: ActiveTab
  ) => {
    const nextTab = getNextViewTab(visibleDesktopTabIds, currentTab, event.key);
    if (!nextTab) return;
    event.preventDefault();
    tabRefs.current[nextTab]?.focus();
    if (nextTab !== activeTab) {
      onTabChange(nextTab);
    }
  };

  return (
    <>
      {/* Desktop hairline tab bar */}
      <nav
        aria-label="Primary views"
        className="hidden md:block w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6 pt-1 mb-6"
      >
        <div
          role="tablist"
          aria-label="App views"
          className="flex items-center gap-1 border-b border-main"
        >
          {desktopTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={getViewTabId(tab.id)}
                type="button"
                role="tab"
                tabIndex={isActive ? 0 : -1}
                aria-selected={isActive}
                aria-controls={getViewTabPanelId(tab.id)}
                onClick={() => onTabChange(tab.id)}
                onKeyDown={(event) => handleDesktopTabKeyDown(event, tab.id)}
                className={`relative flex items-center gap-2 min-h-[44px] px-3.5 text-sm whitespace-nowrap select-none border-b-2 -mb-px transition-colors ${
                  isActive
                    ? 'border-accent text-main font-semibold'
                    : 'border-transparent text-sub font-medium hover:text-main hover:border-border-strong'
                }`}
              >
                <Icon
                  className={`w-4 h-4 ${isActive ? 'text-accent' : 'text-muted'}`}
                  aria-hidden={true}
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile bottom navigation bar */}
      <nav
        aria-label="Primary views"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-card border-t border-main pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5">
          {primaryTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onTabChange(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-1 min-h-[56px] px-1 text-[11px] font-medium transition-colors touch-manipulation ${
                  isActive ? 'text-accent' : 'text-sub hover:text-main'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-3 h-[2px] bg-accent rounded-b-full"
                  />
                )}
                <Icon className="w-[18px] h-[18px]" aria-hidden={true} />
                <span className="truncate max-w-full">{tab.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            aria-expanded={isMoreOpen}
            aria-haspopup="dialog"
            onClick={() => setIsMoreOpen(true)}
            className={`relative flex flex-col items-center justify-center gap-1 min-h-[56px] px-1 text-[11px] font-medium transition-colors touch-manipulation ${
              isSecondaryActive ? 'text-accent' : 'text-sub hover:text-main'
            }`}
          >
            {isSecondaryActive && (
              <span
                aria-hidden="true"
                className="absolute top-0 inset-x-3 h-[2px] bg-accent rounded-b-full"
              />
            )}
            <MoreHorizontal className="w-[18px] h-[18px]" aria-hidden={true} />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Mobile More views sheet */}
      <ModalShell
        isOpen={isMoreOpen}
        onClose={() => setIsMoreOpen(false)}
        title="More views"
        maxWidth="sm"
      >
        <ul className="divide-y divide-subtle list-none m-0 p-0">
          {secondaryTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <li key={tab.id}>
                <button
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    onTabChange(tab.id);
                    setIsMoreOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-3 min-h-[48px] px-2 py-2.5 text-left text-sm transition-colors hover:bg-subtle rounded-[8px] ${
                    isActive ? 'text-main font-semibold' : 'text-sub font-medium'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon
                      className={`w-[18px] h-[18px] ${isActive ? 'text-accent' : 'text-muted'}`}
                      aria-hidden={true}
                    />
                    <span>{tab.label}</span>
                  </span>
                  {isActive && <Check className="w-4 h-4 text-accent" aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
      </ModalShell>
    </>
  );
}
