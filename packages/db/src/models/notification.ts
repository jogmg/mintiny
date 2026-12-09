import { Schema } from 'mongoose';
import { baseSchemaOptions, defineModel, newId } from './common';

export interface NotificationDoc {
  _id: string;
  userId: string;
  channel: 'in-app' | 'discord' | 'telegram' | 'email';
  template: string;
  payload?: unknown;
  status: string;
  attempts: number;
  readAt?: Date;
  sentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<NotificationDoc>(
  {
    _id: { type: String, default: newId },
    userId: { type: String, required: true },
    channel: { type: String, enum: ['in-app', 'discord', 'telegram', 'email'], required: true },
    template: { type: String, required: true },
    payload: Schema.Types.Mixed,
    status: { type: String, default: 'pending' },
    attempts: { type: Number, default: 0 },
    readAt: Date,
    sentAt: Date,
  },
  { ...baseSchemaOptions, collection: 'notifications' },
);

NotificationSchema.index({ status: 1, createdAt: 1 });
NotificationSchema.index({ userId: 1, createdAt: -1 });
NotificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });

export const Notification = defineModel<NotificationDoc>('Notification', NotificationSchema);

export interface AuditLogDoc {
  _id: string;
  actorType: 'user' | 'operator' | 'system';
  actorId?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  ipHash?: string;
  metadata?: unknown;
  createdAt: Date;
  updatedAt: Date;
}

const AuditLogSchema = new Schema<AuditLogDoc>(
  {
    _id: { type: String, default: newId },
    actorType: { type: String, enum: ['user', 'operator', 'system'], required: true },
    actorId: String,
    action: { type: String, required: true },
    targetType: String,
    targetId: String,
    ipHash: String,
    metadata: Schema.Types.Mixed,
  },
  { ...baseSchemaOptions, collection: 'audit_logs' },
);

AuditLogSchema.index({ actorId: 1, createdAt: -1 });
AuditLogSchema.index({ action: 1, createdAt: -1 });
AuditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 365 });

export const AuditLog = defineModel<AuditLogDoc>('AuditLog', AuditLogSchema);
