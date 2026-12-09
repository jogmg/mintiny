import type { IncomingMessage } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { AuthService } from '../auth/auth.service';

vi.mock('../auth/auth.service', () => ({ AuthService: class AuthService {} }));

const db = vi.hoisted(() => ({
  Job: { findOne: vi.fn() },
  JobEvent: { find: vi.fn() },
}));

vi.mock('@mintiny/db', () => db);

import { EventsGateway, accessTokenFromRequest } from './events.gateway';

function leanChain(value: unknown) {
  return { lean: vi.fn().mockResolvedValue(value) };
}

interface FakeClient {
  readyState: number;
  sent: string[];
  closes: Array<{ code: number; reason: string }>;
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
  ping: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
}

function fakeClient(): { client: FakeClient; listeners: Map<string, (data?: unknown) => void> } {
  const listeners = new Map<string, (data?: unknown) => void>();
  const client = {
    readyState: WebSocket.OPEN,
    sent: [] as string[],
    closes: [] as Array<{ code: number; reason: string }>,
    send: vi.fn((data: string) => {
      client.sent.push(data);
    }),
    close: vi.fn((code: number, reason: string) => {
      client.closes.push({ code, reason });
      client.readyState = WebSocket.CLOSED;
    }),
    terminate: vi.fn(() => {
      client.readyState = WebSocket.CLOSED;
    }),
    ping: vi.fn(),
    on: vi.fn((event: string, handler: (data?: unknown) => void) => {
      listeners.set(event, handler);
      return client;
    }),
  };
  return { client, listeners };
}

function fakeAuth() {
  return {
    authenticateAccess: vi.fn(async () => ({
      userId: 'user_1',
      sessionId: 'sess_1',
      address: '0x00000000000000000000000000000000000000aa',
    })),
  };
}

function request(cookie?: string, authorization?: string): IncomingMessage {
  return {
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(authorization ? { authorization } : {}),
    },
  } as IncomingMessage;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('accessTokenFromRequest', () => {
  it('reads the access cookie and decodes it', () => {
    expect(accessTokenFromRequest(request('other=1; mintiny_access=abc%2Fdef'))).toBe('abc/def');
  });

  it('prefers a bearer token', () => {
    expect(accessTokenFromRequest(request('mintiny_access=cookie', 'Bearer header-token'))).toBe(
      'header-token',
    );
  });

  it('returns undefined when no token is present', () => {
    expect(accessTokenFromRequest(request())).toBeUndefined();
  });
});

describe('EventsGateway', () => {
  it('accepts a valid access cookie and sends a ready frame', async () => {
    const auth = fakeAuth();
    const gateway = new EventsGateway(auth as unknown as AuthService);
    const { client } = fakeClient();

    await gateway.handleConnection(client as unknown as WebSocket, request('mintiny_access=token'));

    expect(auth.authenticateAccess).toHaveBeenCalledWith('token');
    expect(client.closes).toEqual([]);
    expect(JSON.parse(client.sent[0] ?? '{}')).toMatchObject({
      type: 'ready',
      userId: 'user_1',
      address: '0x00000000000000000000000000000000000000aa',
    });

    gateway.handleDisconnect(client as unknown as WebSocket);
  });

  it('closes a connection with 1008 when the cookie is missing', async () => {
    const gateway = new EventsGateway(fakeAuth() as unknown as AuthService);
    const { client } = fakeClient();

    await gateway.handleConnection(client as unknown as WebSocket, request());

    expect(client.closes).toEqual([{ code: 1008, reason: 'Missing session' }]);
  });

  it('closes a connection with 1008 when the session is invalid', async () => {
    const auth = fakeAuth();
    auth.authenticateAccess.mockRejectedValueOnce(new Error('revoked'));
    const gateway = new EventsGateway(auth as unknown as AuthService);
    const { client } = fakeClient();

    await gateway.handleConnection(client as unknown as WebSocket, request('mintiny_access=bad'));

    expect(client.closes).toEqual([{ code: 1008, reason: 'Invalid or expired session' }]);
  });

  it('answers an application-level ping with a pong', async () => {
    const gateway = new EventsGateway(fakeAuth() as unknown as AuthService);
    const { client, listeners } = fakeClient();

    await gateway.handleConnection(client as unknown as WebSocket, request('mintiny_access=token'));
    listeners.get('message')?.(Buffer.from(JSON.stringify({ type: 'ping' })));

    expect(JSON.parse(client.sent.at(-1) ?? '{}')).toMatchObject({ type: 'pong' });
    gateway.handleDisconnect(client as unknown as WebSocket);
  });

  it('pushes a frame to every socket for the same user', async () => {
    const gateway = new EventsGateway(fakeAuth() as unknown as AuthService);
    const first = fakeClient();
    const second = fakeClient();

    await gateway.handleConnection(
      first.client as unknown as WebSocket,
      request('mintiny_access=token'),
    );
    await gateway.handleConnection(
      second.client as unknown as WebSocket,
      request('mintiny_access=token'),
    );

    const delivered = gateway.emitToUser('user_1', { type: 'job.updated', jobId: 'job_1' });

    expect(delivered).toBe(2);
    expect(JSON.parse(first.client.sent.at(-1) ?? '{}')).toMatchObject({
      type: 'job.updated',
      jobId: 'job_1',
    });
    expect(JSON.parse(second.client.sent.at(-1) ?? '{}')).toMatchObject({ type: 'job.updated' });
    expect(gateway.emitToUser('user_2', { type: 'job.updated' })).toBe(0);

    gateway.handleDisconnect(first.client as unknown as WebSocket);
    gateway.handleDisconnect(second.client as unknown as WebSocket);
    expect(gateway.emitToUser('user_1', { type: 'job.updated' })).toBe(0);
  });

  it('replays owner-scoped job events after the last event id', async () => {
    const gateway = new EventsGateway(fakeAuth() as unknown as AuthService);
    const { client } = fakeClient();

    await gateway.handleConnection(client as unknown as WebSocket, request('mintiny_access=token'));

    db.Job.findOne.mockReturnValue(leanChain({ _id: 'job_1', userId: 'user_1' }));
    db.JobEvent.find.mockReturnValue({
      sort: vi.fn().mockReturnValue({
        limit: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue([
            {
              seq: 3,
              type: 'job.firing',
              level: 'info',
              message: 'Building',
              createdAt: new Date('2026-12-09T12:00:00Z'),
              updatedAt: new Date('2026-12-09T12:00:00Z'),
            },
          ]),
        }),
      }),
    });

    const replayed = await gateway.resumeJobEvents(client as unknown as WebSocket, 'job_1', 2);

    expect(replayed).toBe(1);
    expect(db.Job.findOne).toHaveBeenCalledWith({ _id: 'job_1', userId: 'user_1' });
    expect(db.JobEvent.find).toHaveBeenCalledWith({ jobId: 'job_1', seq: { $gt: 2 } });
    expect(JSON.parse(client.sent.at(-1) ?? '{}')).toMatchObject({
      type: 'job.events',
      jobId: 'job_1',
      lastEventId: 3,
      events: [
        {
          seq: 3,
          type: 'job.firing',
          createdAt: '2026-12-09T12:00:00.000Z',
        },
      ],
    });

    gateway.handleDisconnect(client as unknown as WebSocket);
  });

  it('does not replay events for a job the user does not own', async () => {
    const gateway = new EventsGateway(fakeAuth() as unknown as AuthService);
    const { client } = fakeClient();

    await gateway.handleConnection(client as unknown as WebSocket, request('mintiny_access=token'));
    db.Job.findOne.mockReturnValue(leanChain(null));

    const replayed = await gateway.resumeJobEvents(client as unknown as WebSocket, 'job_other', 0);

    expect(replayed).toBe(0);
    expect(db.JobEvent.find).not.toHaveBeenCalled();
    expect(JSON.parse(client.sent.at(-1) ?? '{}')).toMatchObject({
      type: 'error',
      code: 'NOT_FOUND',
    });

    gateway.handleDisconnect(client as unknown as WebSocket);
  });

  it('starts a replay when the client sends a resume frame', async () => {
    const gateway = new EventsGateway(fakeAuth() as unknown as AuthService);
    const { client, listeners } = fakeClient();

    await gateway.handleConnection(client as unknown as WebSocket, request('mintiny_access=token'));
    const replay = vi.spyOn(gateway, 'resumeJobEvents').mockResolvedValue(0);

    listeners.get('message')?.(
      Buffer.from(JSON.stringify({ type: 'resume', jobId: 'job_1', lastEventId: 4 })),
    );

    expect(replay).toHaveBeenCalledWith(client, 'job_1', 4);
    gateway.handleDisconnect(client as unknown as WebSocket);
  });

  it('pings live clients and terminates unresponsive ones', async () => {
    const gateway = new EventsGateway(fakeAuth() as unknown as AuthService);
    const { client } = fakeClient();

    await gateway.handleConnection(client as unknown as WebSocket, request('mintiny_access=token'));

    vi.advanceTimersByTime(30_000);
    expect(client.ping).toHaveBeenCalledTimes(1);
    expect(client.terminate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(30_000);
    expect(client.terminate).toHaveBeenCalledTimes(1);
  });
});
