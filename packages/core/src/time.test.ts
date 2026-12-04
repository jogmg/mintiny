import { describe, expect, it } from 'vitest';
import { TimeParseError, isValidTimeZone, parseDuration, parseTime } from './time';

const NOW = new Date('2026-12-05T12:00:00.000Z');

describe('parseDuration', () => {
  it('parses compact and spaced durations', () => {
    expect(parseDuration('30m')).toBe(30 * 60_000);
    expect(parseDuration('2h30m')).toBe(2 * 3_600_000 + 30 * 60_000);
    expect(parseDuration('1h 30m')).toBe(1 * 3_600_000 + 30 * 60_000);
    expect(parseDuration('1 day')).toBe(86_400_000);
    expect(parseDuration('in 45 minutes')).toBe(45 * 60_000);
    expect(parseDuration('1.5h')).toBe(1.5 * 3_600_000);
  });

  it('rejects zero, negative, and unknown durations', () => {
    expect(() => parseDuration('0m')).toThrow(/greater than zero/);
    expect(() => parseDuration('-5m')).toThrow(TimeParseError);
    expect(() => parseDuration('5 lightyears')).toThrow(/Unknown duration unit/);
    expect(() => parseDuration('soon')).toThrow(TimeParseError);
  });
});

describe('parseTime', () => {
  it('parses ISO timestamps with and without an offset', () => {
    expect(parseTime('2026-12-05T18:30:00Z').at.toISOString()).toBe('2026-12-05T18:30:00.000Z');
    expect(parseTime('2026-12-05T19:30:00+01:00').at.toISOString()).toBe(
      '2026-12-05T18:30:00.000Z',
    );
    expect(parseTime('2026-12-05 18:30').at.toISOString()).toBe('2026-12-05T18:30:00.000Z');
  });

  it('interprets zone-less ISO timestamps in the requested time zone', () => {
    expect(parseTime('2026-12-05T18:30', { timeZone: 'America/New_York' }).at.toISOString()).toBe(
      '2026-12-05T23:30:00.000Z',
    );

    expect(parseTime('2026-12-05', { timeZone: 'America/New_York' }).at.toISOString()).toBe(
      '2026-12-05T05:00:00.000Z',
    );
  });

  it('parses Unix seconds and milliseconds', () => {
    expect(parseTime('1796581800').at.toISOString()).toBe('2026-12-06T18:30:00.000Z');
    expect(parseTime('1796581800000').at.toISOString()).toBe('2026-12-06T18:30:00.000Z');
  });

  it('parses relative times against the supplied now', () => {
    expect(parseTime('in 30m', { now: NOW }).at.toISOString()).toBe('2026-12-05T12:30:00.000Z');
    expect(parseTime('2h30m', { now: NOW }).at.toISOString()).toBe('2026-12-05T14:30:00.000Z');
    expect(parseTime('1 day', { now: NOW }).at.toISOString()).toBe('2026-12-06T12:00:00.000Z');
  });

  it('parses the next clock occurrence in UTC', () => {
    expect(parseTime('18:30', { now: NOW }).at.toISOString()).toBe('2026-12-05T18:30:00.000Z');
    expect(parseTime('11:00', { now: NOW }).at.toISOString()).toBe('2026-12-06T11:00:00.000Z');
    expect(parseTime('8:30 pm', { now: NOW }).at.toISOString()).toBe('2026-12-05T20:30:00.000Z');
    expect(parseTime('12:00 am', { now: NOW }).at.toISOString()).toBe('2026-12-06T00:00:00.000Z');
  });

  it('parses the next clock occurrence in a named time zone', () => {
    expect(parseTime('18:30', { now: NOW, timeZone: 'America/New_York' }).at.toISOString()).toBe(
      '2026-12-05T23:30:00.000Z',
    );

    expect(parseTime('18:30', { now: NOW, timeZone: 'Europe/Berlin' }).at.toISOString()).toBe(
      '2026-12-05T17:30:00.000Z',
    );
  });

  it('rejects invalid times and zones', () => {
    expect(() => parseTime('')).toThrow(TimeParseError);
    expect(() => parseTime('nope')).toThrow(/Unable to parse time/);
    expect(() => parseTime('25:00')).toThrow(/clock time is not valid/);
    expect(() => parseTime('2026-02-31')).toThrow(/does not exist/);
    expect(() => parseTime('in 5m ago', { now: NOW })).toThrow(/Unexpected "ago"/);
    expect(() => parseTime('18:30', { timeZone: 'Mars/Olympus' })).toThrow(/Unknown time zone/);
  });

  it('validates IANA time zones', () => {
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});
