export interface LiveAnnouncerSlots {
  polite: [string, string];
  assertive: [string, string];
}

export interface LiveAnnounceOptions {
  debounceMs?: number;
}

export interface LiveAnnouncerTimerDeps {
  setTimeoutFn?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
}

export interface LiveAnnouncerController {
  announcePolite: (message: string, options?: LiveAnnounceOptions) => void;
  announceAssertive: (message: string) => void;
  clear: () => void;
  getSlots: () => LiveAnnouncerSlots;
}

const INITIAL_SLOTS: LiveAnnouncerSlots = {
  polite: ['', ''],
  assertive: ['', ''],
};

/**
 * Alternates between two persistent polite slots and two persistent assertive slots
 * so repeated identical messages still trigger screen-reader announcements without
 * relying on brittle DOM node remounts.
 */
export function createLiveAnnouncerController(
  onSlotsChange: (slots: LiveAnnouncerSlots) => void,
  deps: LiveAnnouncerTimerDeps = {}
): LiveAnnouncerController {
  const setTimeoutFn = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimeoutFn = deps.clearTimeoutFn ?? ((id) => clearTimeout(id));

  let slots: LiveAnnouncerSlots = {
    polite: [...INITIAL_SLOTS.polite] as [string, string],
    assertive: [...INITIAL_SLOTS.assertive] as [string, string],
  };
  let politeSlotIndex: 0 | 1 = 0;
  let assertiveSlotIndex: 0 | 1 = 0;
  let pendingPoliteTimer: ReturnType<typeof setTimeout> | null = null;

  const clearPendingPoliteTimer = () => {
    if (pendingPoliteTimer !== null) {
      clearTimeoutFn(pendingPoliteTimer);
      pendingPoliteTimer = null;
    }
  };

  const commitPolite = (trimmed: string) => {
    const nextPolite: [string, string] = ['', ''];
    nextPolite[politeSlotIndex] = trimmed;
    politeSlotIndex = politeSlotIndex === 0 ? 1 : 0;
    slots = {
      polite: nextPolite,
      assertive: slots.assertive,
    };
    onSlotsChange(slots);
  };

  const commitAssertive = (trimmed: string) => {
    const nextAssertive: [string, string] = ['', ''];
    nextAssertive[assertiveSlotIndex] = trimmed;
    assertiveSlotIndex = assertiveSlotIndex === 0 ? 1 : 0;
    slots = {
      polite: slots.polite,
      assertive: nextAssertive,
    };
    onSlotsChange(slots);
  };

  return {
    announcePolite(message: string, options?: LiveAnnounceOptions) {
      const trimmed = message.trim();
      if (!trimmed) return;

      clearPendingPoliteTimer();

      const debounceMs = options?.debounceMs ?? 0;
      if (debounceMs > 0) {
        pendingPoliteTimer = setTimeoutFn(() => {
          pendingPoliteTimer = null;
          commitPolite(trimmed);
        }, debounceMs);
        return;
      }

      commitPolite(trimmed);
    },

    announceAssertive(message: string) {
      const trimmed = message.trim();
      if (!trimmed) return;
      commitAssertive(trimmed);
    },

    clear() {
      clearPendingPoliteTimer();
    },

    getSlots() {
      return {
        polite: [...slots.polite] as [string, string],
        assertive: [...slots.assertive] as [string, string],
      };
    },
  };
}
