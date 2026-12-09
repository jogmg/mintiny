import { Logger } from '@nestjs/common';
import {
  WebSocketGateway,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
} from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import { WebSocket, type RawData } from 'ws';
import { Job, JobEvent, type JobDoc, type JobEventDoc } from '@mintiny/db';
import { AuthService } from '../auth/auth.service';
import { ACCESS_COOKIE } from '../auth/cookies';

const HEARTBEAT_INTERVAL_MS = 30_000;
const UNAUTHORIZED_CLOSE_CODE = 1008;
const MAX_RESUME_EVENTS = 200;

interface ClientState {
  userId: string;
  alive: boolean;
  heartbeat: NodeJS.Timeout;
}

/**
 * Authenticated WebSocket endpoint at `/ws`.
 *
 * Browsers authenticate with the host-only `mintiny_access` cookie set by the
 * SIWE flow; non-browser clients may send `Authorization: Bearer <token>`.
 * Connections with a missing, invalid, or revoked session are closed with
 * policy-violation code 1008. A 30s ping/pong heartbeat drops dead sockets.
 */
@WebSocketGateway({ path: '/ws' })
export class EventsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(EventsGateway.name);
  private readonly clients = new WeakMap<WebSocket, ClientState>();
  private readonly clientsByUser = new Map<string, Set<WebSocket>>();

  constructor(private readonly auth: AuthService) {}

  async handleConnection(client: WebSocket, request: IncomingMessage): Promise<void> {
    const token = accessTokenFromRequest(request);
    if (!token) {
      this.reject(client, 'Missing session');
      return;
    }

    let user;
    try {
      user = await this.auth.authenticateAccess(token);
    } catch {
      this.reject(client, 'Invalid or expired session');
      return;
    }

    if (client.readyState !== WebSocket.OPEN) return;

    const state: ClientState = {
      userId: user.userId,
      alive: true,
      heartbeat: setInterval(() => this.heartbeat(client), HEARTBEAT_INTERVAL_MS),
    };
    state.heartbeat.unref?.();
    this.clients.set(client, state);
    this.addClient(user.userId, client);

    client.on('pong', () => {
      const current = this.clients.get(client);
      if (current) current.alive = true;
    });
    client.on('message', (data) => this.onMessage(client, data));
    client.on('error', (error) => {
      this.logger.debug(`WebSocket error for ${user.address}: ${error.message}`);
    });

    this.send(client, {
      type: 'ready',
      address: user.address,
      userId: user.userId,
      ts: Date.now(),
    });
    this.logger.debug(`WebSocket connected: ${user.address}`);
  }

  handleDisconnect(client: WebSocket): void {
    this.stopHeartbeat(client);
  }

  /**
   * Publish a frame to every live socket owned by a user. Returns the number of
   * sockets that are currently open for that user.
   */
  emitToUser(userId: string, payload: unknown): number {
    const sockets = this.clientsByUser.get(userId);
    if (!sockets) return 0;

    let delivered = 0;
    for (const client of sockets) {
      if (client.readyState !== WebSocket.OPEN) continue;
      this.send(client, payload);
      delivered += 1;
    }
    return delivered;
  }

  /**
   * Replay persisted job events after `lastEventId` to a reconnecting client.
   * Scoped to the authenticated owner, so a client cannot resume another user's
   * job by guessing an id. Returns the number of replayed events.
   */
  async resumeJobEvents(client: WebSocket, jobId: string, lastEventId: number): Promise<number> {
    const state = this.clients.get(client);
    if (!state || client.readyState !== WebSocket.OPEN) return 0;

    const id = jobId.trim();
    if (!id || id.length > 200) return 0;
    const after = Number.isFinite(lastEventId) ? Math.max(0, Math.floor(lastEventId)) : 0;

    const job = await Job.findOne({ _id: id, userId: state.userId }).lean<JobDoc>();
    if (!job) {
      this.send(client, {
        type: 'error',
        code: 'NOT_FOUND',
        message: 'Job not found',
        ts: Date.now(),
      });
      return 0;
    }

    const events = await JobEvent.find({ jobId: id, seq: { $gt: after } })
      .sort({ seq: 1 })
      .limit(MAX_RESUME_EVENTS)
      .lean<JobEventDoc[]>();

    this.send(client, {
      type: 'job.events',
      jobId: id,
      events: events.map(serializeJobEvent),
      lastEventId: events.length > 0 ? events[events.length - 1]!.seq : after,
      ts: Date.now(),
    });
    return events.length;
  }

  private heartbeat(client: WebSocket): void {
    const state = this.clients.get(client);
    if (!state) return;

    if (!state.alive) {
      this.logger.debug('Terminating unresponsive WebSocket client');
      this.stopHeartbeat(client);
      client.terminate();
      return;
    }

    state.alive = false;
    try {
      client.ping();
    } catch {
      this.stopHeartbeat(client);
      client.terminate();
    }
  }

  private onMessage(client: WebSocket, data: RawData): void {
    let message: { type?: unknown; jobId?: unknown; lastEventId?: unknown };
    try {
      message = JSON.parse(data.toString()) as {
        type?: unknown;
        jobId?: unknown;
        lastEventId?: unknown;
      };
    } catch {
      return;
    }

    if (message?.type === 'ping') {
      this.send(client, { type: 'pong', ts: Date.now() });
      return;
    }

    if (message?.type === 'resume') {
      const jobId = typeof message.jobId === 'string' ? message.jobId : '';
      const lastEventId = typeof message.lastEventId === 'number' ? message.lastEventId : 0;
      void this.resumeJobEvents(client, jobId, lastEventId).catch((error: unknown) => {
        this.logger.warn(
          { jobId, error: error instanceof Error ? error.message : String(error) },
          'Could not replay job events',
        );
      });
    }
  }

  private send(client: WebSocket, payload: unknown): void {
    if (client.readyState !== WebSocket.OPEN) return;
    client.send(JSON.stringify(payload));
  }

  private reject(client: WebSocket, reason: string): void {
    this.logger.debug(`Rejecting WebSocket connection: ${reason}`);
    try {
      client.close(UNAUTHORIZED_CLOSE_CODE, reason);
    } catch {
      client.terminate();
    }
  }

  private stopHeartbeat(client: WebSocket): void {
    const state = this.clients.get(client);
    if (!state) return;
    clearInterval(state.heartbeat);
    this.clients.delete(client);
    this.removeClient(state.userId, client);
  }

  private addClient(userId: string, client: WebSocket): void {
    const sockets = this.clientsByUser.get(userId) ?? new Set<WebSocket>();
    sockets.add(client);
    this.clientsByUser.set(userId, sockets);
  }

  private removeClient(userId: string, client: WebSocket): void {
    const sockets = this.clientsByUser.get(userId);
    if (!sockets) return;
    sockets.delete(client);
    if (sockets.size === 0) this.clientsByUser.delete(userId);
  }
}

/**
 * Read the access token from the bearer header or the access cookie. Cookies
 * are parsed here instead of relying on Express middleware because upgrade
 * requests never pass through the HTTP router.
 */
export function accessTokenFromRequest(request: IncomingMessage): string | undefined {
  const header = request.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const bearer = header.slice(7).trim();
    if (bearer) return bearer;
  }

  const cookie = request.headers.cookie;
  if (!cookie) return undefined;

  for (const entry of cookie.split(';')) {
    const separator = entry.indexOf('=');
    if (separator < 0) continue;

    const name = entry.slice(0, separator).trim();
    if (name !== ACCESS_COOKIE) continue;

    const value = entry.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  return undefined;
}

function serializeJobEvent(event: JobEventDoc): Record<string, unknown> {
  return {
    seq: event.seq,
    type: event.type,
    level: event.level,
    ...(event.message ? { message: event.message } : {}),
    ...(event.data !== undefined ? { data: event.data } : {}),
    createdAt: event.createdAt.toISOString(),
  };
}
