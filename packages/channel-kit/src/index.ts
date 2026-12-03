export type ChannelSurface = 'discord' | 'telegram' | 'web';

export type Protection =
  | { mode: 'auto' }
  | { mode: 'max-unit'; maxWei: string }
  | { mode: 'max-total'; maxWei: string }
  | { mode: 'free' }
  | { mode: 'off' };

export type Intent =
  | { kind: 'drop.lookup'; target: string }
  | { kind: 'wallet.list' }
  | { kind: 'wallet.create'; count: number; label?: string }
  | { kind: 'wallet.import.link' }
  | { kind: 'wallet.export.link'; walletId: string }
  | { kind: 'eligibility.check'; target: string; walletIds: string[] }
  | {
      kind: 'mint.quote';
      target: string;
      walletId: string;
      quantity: number;
      protection?: Protection;
    }
  | { kind: 'mint.execute'; quoteId: string }
  | {
      kind: 'job.create';
      target: string;
      mode: 'at' | 'open';
      runAt?: string;
      walletIds: string[];
      quantity: number;
      protection?: Protection;
    }
  | { kind: 'job.list' }
  | { kind: 'job.cancel'; jobId: string }
  | { kind: 'job.detail'; jobId: string };

export interface IntentResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}

export interface ConversationState {
  surface: ChannelSurface;
  providerUserId: string;
  pendingIntent?: Intent;
}
