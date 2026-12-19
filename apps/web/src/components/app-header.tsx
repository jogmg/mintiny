'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, useEffect, useState } from 'react';
import { LuMenu, LuX } from 'react-icons/lu';
import { formatUnreadCount, useUnreadNotificationCount } from '@/lib/notifications';
import { ConnectWalletButton } from './connect-wallet';

const APP_NAV = [
  { href: '/app', label: 'Resolve drop' },
  { href: '/app/jobs', label: 'Jobs' },
  { href: '/app/notifications', label: 'Notifications' },
];

function unreadLabel(count: number | null): string {
  if (count === null || count <= 0) return '';
  return `${count} unread ${count === 1 ? 'notification' : 'notifications'}`;
}

function UnreadDot({ count }: { count: number | null }) {
  const compact = count === null ? '' : formatUnreadCount(count);
  if (!compact) return null;
  return (
    <span className="unread-dot" aria-hidden="true">
      {compact}
    </span>
  );
}

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === '/app')
    return (
      pathname === '/app' || pathname.startsWith('/app/drop/') || pathname.startsWith('/app/mint/')
    );
  if (href === '/app/jobs') return pathname === '/app/jobs' || pathname.startsWith('/app/jobs/');
  if (href === '/app/notifications') return pathname.startsWith('/app/notifications');
  return pathname === href;
}

export function AppHeader() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const unread = useUnreadNotificationCount();
  const unreadText = unreadLabel(unread);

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
          {APP_NAV.map((item, index) => {
            const active = isActive(pathname, item.href);
            return (
              <Fragment key={item.href}>
                {index > 0 ? (
                  <span
                    className="mx-2 hidden h-5 border-l-2 border-dashed border-[var(--border-soft)] lg:block"
                    aria-hidden="true"
                  />
                ) : null}
                <Link
                  href={item.href}
                  className={`menubar-link ${active ? 'is-active' : ''}`.trim()}
                  aria-current={active ? 'page' : undefined}
                >
                  <span>{item.label}</span>
                  {item.href === '/app/notifications' && unreadText ? (
                    <>
                      <UnreadDot count={unread} />
                      <span className="sr-only">, {unreadText}</span>
                    </>
                  ) : null}
                </Link>
              </Fragment>
            );
          })}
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
            aria-label={
              menuOpen ? 'Close menu' : unreadText ? `Open menu, ${unreadText}` : 'Open menu'
            }
            onClick={() => setMenuOpen((value) => !value)}
          >
            {menuOpen ? <LuX aria-hidden="true" /> : <LuMenu aria-hidden="true" />}
            <span>Menu</span>
            <UnreadDot count={unread} />
          </button>
        </div>
      </div>

      {menuOpen ? (
        <div id="mobile-nav-panel" className="mobile-nav-panel">
          <nav className="mx-auto flex w-full max-w-[1320px] flex-col" aria-label="Mobile">
            {APP_NAV.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`menubar-link ${active ? 'is-active' : ''}`.trim()}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  <span>{item.label}</span>
                  {item.href === '/app/notifications' && unreadText ? (
                    <>
                      <UnreadDot count={unread} />
                      <span className="sr-only">, {unreadText}</span>
                    </>
                  ) : null}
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
