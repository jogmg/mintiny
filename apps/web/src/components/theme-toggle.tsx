'use client';

import { useEffect, useState } from 'react';

export function ThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains('dark'));
  }, []);

  function toggle() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('mintiny-theme', next ? 'dark' : 'light');
    } catch {
      // Theme still applies for this page view.
    }
  }

  const label = dark ? 'Switch to light theme' : 'Switch to dark theme';

  return (
    <button
      type="button"
      onClick={toggle}
      className="btn btn-ghost btn-sm"
      aria-label={label}
      title={label}
    >
      <span aria-hidden="true" className="text-sm leading-none">
        {dark ? '☀' : '☾'}
      </span>
      <span className="hidden lg:inline">{dark ? 'Light' : 'Dark'}</span>
    </button>
  );
}
