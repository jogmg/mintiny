'use client';

import { useEffect, useId, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { LuInfo } from 'react-icons/lu';

const VIEWPORT_MARGIN = 12;
const PANEL_GAP = 6;

interface PanelPosition {
  left: number;
  top: number;
}

/**
 * Compact disclosure for explanatory copy. The trigger stays in the layout,
 * while the panel is portaled to the body and clamped inside the viewport so
 * it is never clipped by panels or causes horizontal scrolling.
 */
export function InfoTip({
  label = 'More details',
  children,
  className = '',
}: {
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const triggerRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<PanelPosition | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const details = detailsRef.current;
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!details || !trigger || !panel) return;

    const updatePosition = () => {
      const triggerRect = trigger.getBoundingClientRect();
      const panelWidth = panel.offsetWidth;
      const panelHeight = panel.offsetHeight;
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = window.innerHeight;

      const alignEnd = details.classList.contains('info-tip-end');
      const preferredLeft = alignEnd ? triggerRect.right - panelWidth : triggerRect.left;
      const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - VIEWPORT_MARGIN - panelWidth);
      const left = Math.min(Math.max(preferredLeft, VIEWPORT_MARGIN), maxLeft);

      let top = triggerRect.bottom + PANEL_GAP;
      if (top + panelHeight > viewportHeight - VIEWPORT_MARGIN) {
        const above = triggerRect.top - PANEL_GAP - panelHeight;
        top =
          above >= VIEWPORT_MARGIN
            ? above
            : Math.max(VIEWPORT_MARGIN, viewportHeight - VIEWPORT_MARGIN - panelHeight);
      }
      const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - VIEWPORT_MARGIN - panelHeight);
      top = Math.min(Math.max(top, VIEWPORT_MARGIN), maxTop);

      const next = { left: Math.round(left), top: Math.round(top) };
      setPosition((previous) =>
        previous && previous.left === next.left && previous.top === next.top ? previous : next,
      );
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [isOpen]);

  function handleToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    const nextOpen = event.currentTarget.open;
    setIsOpen(nextOpen);
    if (!nextOpen) setPosition(null);
  }

  const panel = isOpen
    ? createPortal(
        <div
          ref={panelRef}
          id={panelId}
          className="info-tip-panel"
          style={position ? { left: position.left, top: position.top } : { visibility: 'hidden' }}
          role="note"
        >
          {children}
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <details ref={detailsRef} className={`info-tip ${className}`.trim()} onToggle={handleToggle}>
        <summary
          ref={triggerRef}
          className="info-tip-trigger"
          aria-label={label}
          aria-controls={isOpen ? panelId : undefined}
          title={label}
        >
          <LuInfo aria-hidden="true" />
        </summary>
      </details>
      {panel}
    </>
  );
}
