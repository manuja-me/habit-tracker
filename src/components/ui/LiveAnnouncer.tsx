'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  createLiveAnnouncerController,
  type LiveAnnounceOptions,
  type LiveAnnouncerSlots,
} from './liveAnnouncerController';
import { LIVE_REGION_ROOT_ID } from './modalStack';

export { LIVE_REGION_ROOT_ID };
export type { LiveAnnounceOptions };

export interface LiveAnnouncerContextValue {
  announcePolite: (message: string, options?: LiveAnnounceOptions) => void;
  announceAssertive: (message: string) => void;
}

const NOOP_LIVE_ANNOUNCER: LiveAnnouncerContextValue = {
  announcePolite: () => {},
  announceAssertive: () => {},
};

const LiveAnnouncerContext = createContext<LiveAnnouncerContextValue>(NOOP_LIVE_ANNOUNCER);

const EMPTY_SLOTS: LiveAnnouncerSlots = {
  polite: ['', ''],
  assertive: ['', ''],
};

export function LiveAnnouncerProvider({ children }: { children: React.ReactNode }) {
  const [slots, setSlots] = useState<LiveAnnouncerSlots>(EMPTY_SLOTS);
  const [controller] = useState(() =>
    createLiveAnnouncerController((nextSlots) => {
      setSlots(nextSlots);
    })
  );

  useEffect(() => {
    return () => {
      controller.clear();
    };
  }, [controller]);

  const announcePolite = useCallback(
    (message: string, options?: LiveAnnounceOptions) => {
      controller.announcePolite(message, options);
    },
    [controller]
  );

  const announceAssertive = useCallback(
    (message: string) => {
      controller.announceAssertive(message);
    },
    [controller]
  );

  const value = useMemo<LiveAnnouncerContextValue>(
    () => ({ announcePolite, announceAssertive }),
    [announcePolite, announceAssertive]
  );

  return (
    <LiveAnnouncerContext.Provider value={value}>
      {children}
      <div id={LIVE_REGION_ROOT_ID} className="sr-only">
        <div role="status" aria-live="polite" aria-atomic="true">
          {slots.polite[0]}
        </div>
        <div role="status" aria-live="polite" aria-atomic="true">
          {slots.polite[1]}
        </div>
        <div role="alert" aria-live="assertive" aria-atomic="true">
          {slots.assertive[0]}
        </div>
        <div role="alert" aria-live="assertive" aria-atomic="true">
          {slots.assertive[1]}
        </div>
      </div>
    </LiveAnnouncerContext.Provider>
  );
}

export function useLiveAnnouncer(): LiveAnnouncerContextValue {
  try {
    return useContext(LiveAnnouncerContext);
  } catch {
    return NOOP_LIVE_ANNOUNCER;
  }
}
