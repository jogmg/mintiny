'use client';

import { useEffect, useState } from 'react';
import { Window } from '@/components/ui';

const traceLines = [
  { time: '11:42:01', text: '$ find drop · opensea.io/collection/…' },
  { time: '11:42:02', text: '✓ 4 mint stages found', ok: true },
  { time: '11:42:02', text: '$ check stage 2 · qty 1' },
  { time: '11:42:03', text: '✓ check passed · mint will succeed', ok: true },
  { time: '11:42:03', text: '$ protect price' },
  { time: '11:42:03', text: '✓ quote locked · ready to send', ok: true },
];

const START_DELAY_MS = 450;
const CHAR_DELAY_MS = 24;
const LINE_DONE_PAUSE_MS = 380;
const LOOP_PAUSE_MS = 3200;

interface TypingProgress {
  line: number;
  chars: number;
}

export function HeroTerminal() {
  const [progress, setProgress] = useState<TypingProgress>({ line: 0, chars: 0 });

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;
    let cancelled = false;

    const clearTimer = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };

    const schedule = (delay: number, next: () => void) => {
      clearTimer();
      timer = window.setTimeout(() => {
        timer = undefined;
        if (!cancelled) next();
      }, delay);
    };

    const typeLine = (line: number, chars: number) => {
      setProgress({ line, chars });
      const length = traceLines[line]?.text.length ?? 0;

      if (chars < length) {
        schedule(CHAR_DELAY_MS, () => typeLine(line, chars + 1));
      } else if (line + 1 < traceLines.length) {
        schedule(LINE_DONE_PAUSE_MS, () => typeLine(line + 1, 0));
      } else {
        schedule(LOOP_PAUSE_MS, () => {
          setProgress({ line: 0, chars: 0 });
          schedule(START_DELAY_MS, () => typeLine(0, 1));
        });
      }
    };

    const start = () => {
      clearTimer();
      if (reducedMotion.matches) {
        setProgress({ line: traceLines.length, chars: 0 });
        return;
      }
      setProgress({ line: 0, chars: 0 });
      schedule(START_DELAY_MS, () => typeLine(0, 1));
    };

    start();
    reducedMotion.addEventListener('change', start);

    return () => {
      cancelled = true;
      clearTimer();
      reducedMotion.removeEventListener('change', start);
    };
  }, []);

  const completed = progress.line >= traceLines.length;

  return (
    <Window
      title="mint-engine.log"
      meta={
        <span className="terminal-live">
          <span className="terminal-live-dot" aria-hidden="true" />
          LIVE
        </span>
      }
      className="hero-terminal"
      tight
    >
      {traceLines.map((line, index) => {
        if (completed) {
          return (
            <TerminalLine
              key={`${line.time}-${line.text}`}
              line={line}
              text={line.text}
              typing={false}
            />
          );
        }
        if (index > progress.line) return null;
        const text = index < progress.line ? line.text : line.text.slice(0, progress.chars);
        return (
          <TerminalLine
            key={`${line.time}-${line.text}`}
            line={line}
            text={text}
            typing={index === progress.line}
          />
        );
      })}
      {completed ? (
        <div className="terminal-line terminal-prompt" aria-hidden="true">
          <span className="terminal-prompt-mark">&gt;</span>
          <span className="terminal-cursor" />
        </div>
      ) : null}
    </Window>
  );
}

function TerminalLine({
  line,
  text,
  typing,
}: {
  line: (typeof traceLines)[number];
  text: string;
  typing: boolean;
}) {
  return (
    <div className="terminal-line">
      <span className="terminal-time">{line.time}</span>
      <span className={line.ok ? 'terminal-ok' : undefined}>
        {text}
        {typing ? (
          <span className="terminal-cursor terminal-cursor-inline" aria-hidden="true" />
        ) : null}
      </span>
    </div>
  );
}
