import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  LuArrowLeft,
  LuCircleCheck,
  LuCircleMinus,
  LuInfo,
  LuOctagonAlert,
  LuTriangleAlert,
} from 'react-icons/lu';
import { FiAlertTriangle } from 'react-icons/fi';

type WindowTag = 'section' | 'article' | 'div' | 'aside' | 'main';

interface WindowProps {
  title?: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  flush?: boolean;
  tight?: boolean;
  as?: WindowTag;
  id?: string;
  labelledBy?: string;
}

/**
 * Retro workstation window: hard border, chrome title bar with dots, and a
 * paper body. Shared across every panel so surfaces feel like one desk.
 */
export function Window({
  title,
  meta,
  children,
  className = '',
  bodyClassName = '',
  flush = false,
  tight = false,
  as: Tag = 'section',
  id,
  labelledBy,
}: WindowProps) {
  const body = flush ? 'window-body-flush' : tight ? 'window-body window-body-tight' : 'window-body';

  return (
    <Tag
      id={id}
      aria-labelledby={labelledBy}
      className={`window ${className}`.trim()}
    >
      {title || meta ? (
        <div className="window-bar">
          <span className="window-bar-dot" aria-hidden="true" />
          <span className="window-bar-dot" aria-hidden="true" />
          <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
          <span className="window-bar-title">{title}</span>
          {meta ? <span className="window-bar-meta">{meta}</span> : null}
        </div>
      ) : null}
      <div className={`${body} ${bodyClassName}`.trim()}>{children}</div>
    </Tag>
  );
}

interface PageHeaderProps {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  back?: { href: string; label: string };
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function PageHeader({
  eyebrow,
  title,
  description,
  back,
  actions,
  children,
  className = '',
}: PageHeaderProps) {
  return (
    <header className={`page-enter ${className}`.trim()}>
      {back ? (
        <Link className="back-link" href={back.href}>
          <LuArrowLeft aria-hidden="true" /> {back.label}
        </Link>
      ) : null}
      <div className={`flex flex-wrap items-end justify-between gap-5 ${back ? 'mt-5' : ''}`.trim()}>
        <div className="min-w-0 max-w-3xl">
          {eyebrow ? <p className="eyebrow text-brand">{eyebrow}</p> : null}
          <h1 className="page-title mt-2">{title}</h1>
          {description ? <p className="body-copy mt-3">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}

export function Rule({
  label,
  meta,
  className = '',
}: {
  label: ReactNode;
  meta?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rule ${className}`.trim()}>
      <span className="rule-label">{label}</span>
      {meta ? <span className="rule-meta">{meta}</span> : null}
    </div>
  );
}

export function StatStrip({
  items,
  className = '',
}: {
  items: { label: string; value: ReactNode; title?: string }[];
  className?: string;
}) {
  return (
    <dl className={`stat-strip ${className}`.trim()}>
      {items.map((item) => (
        <div className="stat" key={item.label} title={item.title}>
          <dt className="stat-label">{item.label}</dt>
          <dd className="stat-value">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

type NoteTone = 'info' | 'success' | 'warning' | 'danger' | 'muted';

const NOTE_ICONS = {
  info: LuInfo,
  success: LuCircleCheck,
  warning: LuTriangleAlert,
  danger: LuOctagonAlert,
  muted: LuCircleMinus,
} as const;

export function Note({
  tone = 'info',
  children,
  className = '',
  role,
}: {
  tone?: NoteTone;
  children: ReactNode;
  className?: string;
  role?: 'alert' | 'status';
}) {
  const suffix = tone === 'info' ? '' : `note-${tone}`;
  const Icon = NOTE_ICONS[tone];
  return (
    <div role={role} className={`note ${suffix} ${className}`.trim()}>
      <Icon className="note-icon" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * Inline warning for choices that carry risk. Pairs the alert icon with the
 * shared warning color so it stands out without the weight of a full note.
 */
export function WarningHint({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p className={`warning-hint ${className}`.trim()}>
      <FiAlertTriangle aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/**
 * Compact, accessible disclosure for explanatory copy that would otherwise
 * crowd the interface. Uses a native `<details>` element so it works without
 * client JavaScript and keeps a generous target size for touch and keyboard.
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
  return (
    <details className={`info-tip ${className}`.trim()}>
      <summary className="info-tip-trigger" aria-label={label} title={label}>
        <LuInfo aria-hidden="true" />
      </summary>
      <div className="info-tip-panel" role="note">
        {children}
      </div>
    </details>
  );
}

export function EmptyState({
  title,
  children,
  action,
  className = '',
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`empty-state ${className}`.trim()}>
      <p className="empty-state-title">{title}</p>
      {children ? <div className="empty-state-copy">{children}</div> : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

export function Loader() {
  return (
    <span className="loader" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

export function Badge({
  children,
  tone = 'default',
  className = '',
}: {
  children: ReactNode;
  tone?: 'default' | 'live' | 'success' | 'upcoming' | 'brand' | 'warning' | 'danger' | 'muted' | 'soft';
  className?: string;
}) {
  const toneClass = tone === 'default' ? '' : `badge-${tone}`;
  return <span className={`badge ${toneClass} ${className}`.trim()}>{children}</span>;
}

/** Centered content column shared by every in-app page. */
export function AppShell({
  children,
  narrow = false,
  wide = false,
  className = '',
}: {
  children: ReactNode;
  narrow?: boolean;
  wide?: boolean;
  className?: string;
}) {
  const width = narrow ? 'page-wrap-narrow' : wide ? 'page-wrap-wide' : '';
  return (
    <div className={`page-wrap ${width} page-enter py-10 sm:py-14 ${className}`.trim()}>
      {children}
    </div>
  );
}
