'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, useEffect, useState } from 'react';
import { LuMenu, LuX } from 'react-icons/lu';

const NAV = [
  { href: '/#surfaces', label: 'Surfaces' },
  { href: '/#how', label: 'How it works' },
];

export function SiteHeader() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <header className="menubar">
      <div className="menubar-inner mx-auto w-full max-w-[1320px]">
        <Link href="/" className="menubar-logo" aria-label="Mintiny home">
          <span className="logo-mark" aria-hidden="true">
            M
          </span>
          <span className="logo-word">Mintiny</span>
        </Link>

        <nav className="menubar-nav" aria-label="Primary">
          {NAV.map((item, index) => (
            <Fragment key={item.href}>
              {index > 0 ? (
                <span
                  className="mx-2 hidden h-5 border-l-2 border-dashed border-[var(--border-soft)] lg:block"
                  aria-hidden="true"
                />
              ) : null}
              <Link href={item.href} className="menubar-link">
                {item.label}
              </Link>
            </Fragment>
          ))}
        </nav>

        <div className="menubar-actions">
          <Link className="btn btn-primary btn-sm desktop-connect" href="/app">
            Open app
          </Link>
          <button
            type="button"
            className="btn btn-secondary btn-sm mobile-nav"
            aria-expanded={menuOpen}
            aria-controls="mobile-nav-panel"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setMenuOpen((value) => !value)}
          >
            {menuOpen ? <LuX aria-hidden="true" /> : <LuMenu aria-hidden="true" />}
            <span>Menu</span>
          </button>
        </div>
      </div>

      {menuOpen ? (
        <div id="mobile-nav-panel" className="mobile-nav-panel">
          <nav className="mx-auto flex w-full max-w-[1320px] flex-col" aria-label="Mobile">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="menubar-link"
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </Link>
            ))}
            <Link
              className="btn btn-primary btn-block mt-3"
              href="/app"
              onClick={() => setMenuOpen(false)}
            >
              Open app
            </Link>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
