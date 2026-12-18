'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LuMenu, LuX } from 'react-icons/lu';
import { ConnectWalletButton } from './connect-wallet';

const PRIMARY_NAV = [
  { href: '/app/drop', label: 'Resolve drop' },
  { href: '/app/jobs', label: 'Jobs' },
  { href: '/app/notifications', label: 'Notifications' },
];

const SECONDARY_NAV = [
  { href: '/#surfaces', label: 'Surfaces' },
  { href: '/#how', label: 'How it works' },
];

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === '/app/drop') return pathname === '/app/drop' || pathname.startsWith('/app/drop/');
  if (href === '/app/jobs') return pathname === '/app/jobs' || pathname.startsWith('/app/jobs/');
  if (href === '/app/notifications') return pathname.startsWith('/app/notifications');
  return pathname === href;
}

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
          <span className="badge badge-soft hidden xl:inline-flex">Mint desk</span>
        </Link>

        <nav className="menubar-nav" aria-label="Primary">
          {PRIMARY_NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`menubar-link ${active ? 'is-active' : ''}`.trim()}
                aria-current={active ? 'page' : undefined}
              >
                {item.label}
              </Link>
            );
          })}
          <span
            className="mx-2 hidden h-5 border-l-2 border-dashed border-[var(--border-soft)] lg:block"
            aria-hidden="true"
          />
          {SECONDARY_NAV.map((item) => (
            <Link key={item.href} href={item.href} className="menubar-link hidden lg:inline-flex">
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="menubar-actions">
          <ConnectWalletButton
            className="btn btn-primary btn-sm desktop-connect"
            connectedLabel="Connected"
          >
            Connect wallet
          </ConnectWalletButton>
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
            {[...PRIMARY_NAV, ...SECONDARY_NAV].map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`menubar-link ${active ? 'is-active' : ''}`.trim()}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  {item.label}
                </Link>
              );
            })}
            <ConnectWalletButton
              className="btn btn-primary btn-block mt-3"
              connectedLabel="Connected"
              onClick={() => setMenuOpen(false)}
            >
              Connect wallet
            </ConnectWalletButton>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
