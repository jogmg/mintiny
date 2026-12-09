import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import { NotificationsService } from './notifications.service';
import { listNotificationsQuerySchema, notificationParamsSchema } from './notifications.schemas';

@Controller('notifications')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Query() query: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(listNotificationsQuerySchema, query ?? {});
    return this.notifications.list(user.userId, input);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() user: AuthUser) {
    return this.notifications.unreadCount(user.userId).then((count) => ({ count }));
  }

  @Post('read-all')
  markAllRead(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.userId);
  }

  @Post(':id/read')
  markRead(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(notificationParamsSchema, params);
    return this.notifications.markRead(user.userId, input.id);
  }
}
