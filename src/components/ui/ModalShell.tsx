'use client';

import React, { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  getOrCreateModalRoot,
  getPanelFocusables,
  isTopModal,
  pushModal,
  removeModal,
} from './modalStack';
import { focusModalTransitionTarget } from './focusManagement';

export { focusModalTransitionTarget };

export interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  focusTransitionKey?: string | number | boolean;
  role?: 'dialog' | 'alertdialog';
  dismissible?: boolean;
}

const MAX_WIDTH_CLASS: Record<NonNullable<ModalShellProps['maxWidth']>, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-xl',
  '2xl': 'sm:max-w-2xl',
};

const ModalPortalContext = createContext<HTMLElement | null>(null);

export function useModalPortalContainer(): HTMLElement | null {
  return useContext(ModalPortalContext);
}

export function ModalShell({
  isOpen,
  onClose: onCloseProp,
  title,
  description,
  maxWidth = 'md',
  children,
  footer,
  className = '',
  bodyClassName = 'px-5 pt-4 pb-6',
  focusTransitionKey,
  role = 'dialog',
  dismissible = true,
}: ModalShellProps) {
  const modalId = useId();
  const titleId = useId();
  const descriptionId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const onClose = dismissible ? onCloseProp : undefined;
  const onCloseRef = useRef(onCloseProp);
  const dismissibleRef = useRef(dismissible);
  const prevFocusTransitionKeyRef = useRef(focusTransitionKey);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);
  const [isBodyOverflowing, setIsBodyOverflowing] = useState(false);

  useEffect(() => {
    onCloseRef.current = onCloseProp;
    dismissibleRef.current = dismissible;
  }, [onCloseProp, dismissible]);

  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;

    pushModal({
      id: modalId,
      getContainer: () => wrapperRef.current,
      getPanel: () => panelRef.current,
      onClose: () => {
        if (dismissibleRef.current) {
          onCloseRef.current();
        }
      },
    });

    const focusTimer = window.requestAnimationFrame(() => {
      if (!isTopModal(modalId)) return;
      const panel = panelRef.current;
      if (!panel) return;
      const firstFocusable = getPanelFocusables(panel)[0];
      if (firstFocusable) {
        firstFocusable.focus();
      } else {
        panel.focus();
      }
    });

    return () => {
      window.cancelAnimationFrame(focusTimer);
      removeModal(modalId);

      if (
        previouslyFocused &&
        previouslyFocused.isConnected &&
        typeof previouslyFocused.focus === 'function'
      ) {
        previouslyFocused.focus();
      }
    };
  }, [isOpen, modalId]);

  useEffect(() => {
    if (!isOpen) {
      prevFocusTransitionKeyRef.current = focusTransitionKey;
      return;
    }

    if (prevFocusTransitionKeyRef.current === focusTransitionKey) {
      return;
    }
    prevFocusTransitionKeyRef.current = focusTransitionKey;

    const focusTimer = window.requestAnimationFrame(() => {
      if (!isTopModal(modalId)) return;
      const panel = panelRef.current;
      if (!panel) return;
      focusModalTransitionTarget(panel);
    });

    return () => {
      window.cancelAnimationFrame(focusTimer);
    };
  }, [isOpen, focusTransitionKey, modalId]);

  useEffect(() => {
    if (!isOpen) return;
    const bodyEl = bodyRef.current;
    if (!bodyEl) return;

    const updateOverflow = () => {
      setIsBodyOverflowing(bodyEl.scrollHeight > bodyEl.clientHeight);
    };

    const frameId = window.requestAnimationFrame(updateOverflow);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateOverflow);
      observer.observe(bodyEl);
      Array.from(bodyEl.children).forEach((child) => {
        observer?.observe(child);
      });
    }

    window.addEventListener('resize', updateOverflow);

    return () => {
      window.cancelAnimationFrame(frameId);
      observer?.disconnect();
      window.removeEventListener('resize', updateOverflow);
    };
  }, [isOpen, children]);

  if (!isOpen) return null;

  const isBodyScrollable = isOpen && isBodyOverflowing;

  const modalContent = (
    <div
      ref={wrapperRef}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 dialog-backdrop-in"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default"
        style={{ backgroundColor: 'var(--scrim)' }}
      />
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`relative z-10 w-full ${MAX_WIDTH_CLASS[maxWidth]} max-h-[90dvh] flex flex-col`}
      >
        <div
          className={`w-full max-h-[90dvh] flex flex-col bg-card text-main border border-main rounded-t-[12px] sm:rounded-[12px] shadow-dialog overflow-hidden dialog-panel-in pb-[env(safe-area-inset-bottom)] sm:pb-0 ${className}`}
        >
          <ModalPortalContext.Provider value={portalContainer}>
            <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-4 border-b border-subtle shrink-0">
              <div className="min-w-0">
                <h2
                  id={titleId}
                  className="font-serif text-[22px] font-medium tracking-[-0.02em] leading-[1.2] text-main"
                >
                  {title}
                </h2>
                {description ? (
                  <p id={descriptionId} className="mt-1 text-sm text-sub leading-[1.45]">
                    {description}
                  </p>
                ) : null}
              </div>
              {dismissible && onClose ? (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close dialog"
                  className="-mr-2 -mt-1.5 flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] text-sub hover:bg-subtle hover:text-main transition-colors"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div
              ref={bodyRef}
              data-modal-body=""
              role={isBodyScrollable ? 'region' : undefined}
              aria-labelledby={isBodyScrollable ? titleId : undefined}
              tabIndex={isBodyScrollable ? 0 : undefined}
              className={`flex-1 overflow-y-auto ${bodyClassName} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)`}
            >
              {children}
            </div>

            {footer ? (
              <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3.5 border-t border-subtle bg-main/40 shrink-0">
                {footer}
              </div>
            ) : null}
          </ModalPortalContext.Provider>
        </div>
        <div ref={setPortalContainer} data-modal-portal-slot="" />
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return role === 'alertdialog' ? modalContent : null;
  }

  let modalRoot: HTMLElement | null = null;
  try {
    modalRoot = document.body ? getOrCreateModalRoot(document) : null;
  } catch {
    modalRoot = null;
  }

  return modalRoot ? createPortal(modalContent, modalRoot) : modalContent;
}
