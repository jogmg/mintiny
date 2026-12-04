import { AppError } from './errors';

export type TimeSource = 'iso' | 'unix' | 'relative' | 'clock';

export interface ParsedTime {
  at: Date;
  source: TimeSource;
  input: string;
  timeZone: string;
}

export interface ParseTimeOptions {
  /** Reference time for relative and clock inputs. Defaults to now. */
  now?: Date;
  /** IANA time zone used for clock and zone-less inputs. Defaults to UTC. */
  timeZone?: string;
}

const DEFAULT_TIME_ZONE = 'UTC';

const UNIT_MS: Record<string, number> = {
  s: 1_000,
  sec: 1_000,
  secs: 1_000,
  second: 1_000,
  seconds: 1_000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hrs: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
  w: 604_800_000,
  wk: 604_800_000,
  wks: 604_800_000,
  week: 604_800_000,
  weeks: 604_800_000,
};

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/i;
const UNIX_RE = /^\d{10}$|^\d{13}$/;
const CLOCK_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i;

export class TimeParseError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('PARSE_ERROR', message, { details });
    this.name = 'TimeParseError';
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Parse a duration into milliseconds. Accepts `30m`, `2h30m`, `1h 30m`,
 * `1 day`, `in 45 minutes`, and decimals such as `1.5h`.
 */
export function parseDuration(input: string): number {
  const raw = input.trim();
  if (!raw) {
    throw timeParseError(input, 'Enter a duration such as "30m" or "2h 15m".');
  }

  const cleaned = raw
    .replace(/^in\s+/i, '')
    .replace(/^\+/, '')
    .trim();
  const re = /(\d+(?:\.\d+)?)\s*([a-z]+)/gi;

  let total = 0;
  let matched = false;
  let match: RegExpExecArray | null;

  while ((match = re.exec(cleaned)) !== null) {
    const amount = Number(match[1]);
    const unit = UNIT_MS[(match[2] ?? '').toLowerCase()];

    if (!unit) {
      throw timeParseError(input, `Unknown duration unit "${match[2] ?? ''}".`);
    }

    total += amount * unit;
    matched = true;
  }

  if (!matched) {
    throw timeParseError(input, 'Enter a duration such as "30m" or "2h 15m".');
  }

  const leftover = cleaned
    .replace(re, '')
    .replace(/\band\b/gi, '')
    .trim();
  if (leftover) {
    throw timeParseError(input, `Unexpected "${leftover}" in the duration.`);
  }

  if (!Number.isFinite(total) || total <= 0) {
    throw timeParseError(input, 'Duration must be greater than zero.');
  }

  return Math.round(total);
}

/**
 * Parse an absolute or relative time.
 *
 * Accepted forms:
 *   - ISO 8601: `2026-12-05T18:30:00Z`, `2026-12-05T18:30:00+01:00`,
 *     `2026-12-05T18:30` (interpreted in `timeZone`), `2026-12-05`
 *     (midnight in `timeZone`)
 *   - Unix seconds (`1765045800`) and milliseconds (`1765045800000`)
 *   - Relative: `in 30m`, `2h30m`, `1h 30m`, `in 2 days`
 *   - Clock time: `18:30`, `08:30:15`, `8:30 pm` (next occurrence in
 *     `timeZone`)
 */
export function parseTime(input: string, options: ParseTimeOptions = {}): ParsedTime {
  const raw = input.trim();
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;

  if (!isValidTimeZone(timeZone)) {
    throw timeParseError(input, `Unknown time zone "${timeZone}".`);
  }

  const now = options.now ?? new Date();
  if (!raw) {
    throw timeParseError(input, 'Enter a time such as "2026-12-05 18:30", "in 30m", or "18:30".');
  }

  const dateOnly = DATE_ONLY_RE.exec(raw);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    assertDateTimeParts(year, month, day, 0, 0, 0, 0, input);

    const at = zonedToUtc({ year, month, day, hour: 0, minute: 0, second: 0, ms: 0 }, timeZone);
    return { at, source: 'iso', input: raw, timeZone };
  }

  const dateTime = DATETIME_RE.exec(raw);
  if (dateTime) {
    const year = Number(dateTime[1]);
    const month = Number(dateTime[2]);
    const day = Number(dateTime[3]);
    const hour = Number(dateTime[4]);
    const minute = Number(dateTime[5]);
    const second = Number(dateTime[6] ?? 0);
    const ms = Number((dateTime[7] ?? '0').padEnd(3, '0'));
    const zone = dateTime[8];

    assertDateTimeParts(year, month, day, hour, minute, second, ms, input);

    if (zone) {
      const zoneSuffix = zone.toUpperCase() === 'Z' ? 'Z' : zone;
      const iso = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}T${pad(hour, 2)}:${pad(
        minute,
        2,
      )}:${pad(second, 2)}.${pad(ms, 3)}${zoneSuffix}`;
      const at = new Date(iso);
      if (Number.isNaN(at.getTime())) {
        throw timeParseError(input, 'That date and time is not valid.');
      }
      return { at, source: 'iso', input: raw, timeZone };
    }

    const at = zonedToUtc({ year, month, day, hour, minute, second, ms }, timeZone);
    return { at, source: 'iso', input: raw, timeZone };
  }

  if (UNIX_RE.test(raw)) {
    const at = new Date(raw.length === 13 ? Number(raw) : Number(raw) * 1_000);
    if (Number.isNaN(at.getTime())) {
      throw timeParseError(input, 'That Unix timestamp is not valid.');
    }
    return { at, source: 'unix', input: raw, timeZone };
  }

  if (looksRelative(raw)) {
    const durationMs = parseDuration(raw);
    return {
      at: new Date(now.getTime() + durationMs),
      source: 'relative',
      input: raw,
      timeZone,
    };
  }

  const clock = CLOCK_RE.exec(raw);
  if (clock) {
    let hour = Number(clock[1]);
    const minute = Number(clock[2]);
    const second = Number(clock[3] ?? 0);
    const meridiem = clock[4]?.toLowerCase();

    if (meridiem) {
      if (hour < 1 || hour > 12) {
        throw timeParseError(input, 'A 12-hour clock time must use an hour from 1 to 12.');
      }
      if (meridiem === 'pm' && hour !== 12) hour += 12;
      if (meridiem === 'am' && hour === 12) hour = 0;
    }

    if (hour > 23 || minute > 59 || second > 59) {
      throw timeParseError(input, 'That clock time is not valid.');
    }

    const at = nextClockTime(now, hour, minute, second, timeZone);
    return { at, source: 'clock', input: raw, timeZone };
  }

  throw timeParseError(input, 'Try "2026-12-05T18:30:00Z", "1765045800", "in 30m", or "18:30".');
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
}

function looksRelative(value: string): boolean {
  if (value.includes(':') || value.includes('-')) return false;
  if (!/^(?:in\s+|\+)?\s*\d/i.test(value)) return false;
  return /[a-z]/i.test(value);
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

function timeParseError(input: string, reason: string): TimeParseError {
  return new TimeParseError(`Unable to parse time "${input}". ${reason}`, { input });
}

function assertDateTimeParts(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  input: string,
): void {
  if (month < 1 || month > 12) {
    throw timeParseError(input, 'The month must be between 01 and 12.');
  }

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) {
    throw timeParseError(input, `Day ${day} does not exist in ${pad(month, 2)}/${year}.`);
  }

  if (hour > 23 || minute > 59 || second > 59 || ms > 999) {
    throw timeParseError(input, 'The time of day is out of range.');
  }
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour) % 24,
    minute: Number(values.minute),
    second: Number(values.second),
    ms: date.getMilliseconds(),
  };
}

function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = zonedParts(date, timeZone);
  const wholeSecond = Math.floor(date.getTime() / 1_000) * 1_000;
  return (
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) -
    wholeSecond
  );
}

function zonedToUtc(parts: ZonedParts, timeZone: string): Date {
  const guess = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.ms,
  );

  const offset = zoneOffsetMs(new Date(guess), timeZone);
  let timestamp = guess - offset;

  // Recompute at the guessed instant so DST transitions settle on the right
  // offset. An ambiguous fall-back time resolves to the first occurrence.
  const adjustedOffset = zoneOffsetMs(new Date(timestamp), timeZone);
  if (adjustedOffset !== offset) timestamp = guess - adjustedOffset;

  return new Date(timestamp);
}

function nextClockTime(
  now: Date,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const today = zonedParts(now, timeZone);

  for (let addDays = 0; addDays <= 3; addDays += 1) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + addDays));
    const candidate = zonedToUtc(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour,
        minute,
        second,
        ms: 0,
      },
      timeZone,
    );

    if (candidate.getTime() > now.getTime()) return candidate;
  }

  return new Date(now.getTime() + 86_400_000);
}
