import { z } from 'zod';

export const listNotificationsQuerySchema = z.object({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const notificationParamsSchema = z.object({
  id: z.string().trim().min(1).max(200),
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
