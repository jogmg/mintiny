'use client';

import { useEffect, useState } from 'react';

interface CountdownProps {
  targetSeconds?: number;
}

function formatCountdown(targetSeconds: number): string {
  const remaining = targetSeconds * 1000 - Date.now();
  if (remaining <= 0) return 'Open now';

  const totalSeconds = Math.floor(remaining / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  return `${minutes}m ${seconds}s`;
}

export function Countdown({ targetSeconds }: CountdownProps) {
  const [label, setLabel] = useState(() =>
    targetSeconds ? formatCountdown(targetSeconds) : 'No confirmed window',
  );

  useEffect(() => {
    if (!targetSeconds) return;
    const timer = window.setInterval(() => setLabel(formatCountdown(targetSeconds)), 1_000);
    return () => window.clearInterval(timer);
  }, [targetSeconds]);

  return (
    <span className="tabular" aria-live="polite">
      {label}
    </span>
  );
}
