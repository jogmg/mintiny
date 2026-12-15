import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import { JobsService } from './jobs.service';
import {
  assessFundingSchema,
  createJobSchema,
  jobParamsSchema,
  listJobsQuerySchema,
} from './jobs.schemas';

@Controller('jobs')
@UseGuards(AuthGuard)
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Post()
  createJob(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(createJobSchema, body ?? {});
    return this.jobs.createJob(user.userId, input);
  }

  @Post('funding')
  assessFunding(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(assessFundingSchema, body ?? {});
    return this.jobs.assessFunding(user.userId, input);
  }

  @Get()
  listJobs(@Query() query: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(listJobsQuerySchema, query ?? {});
    return this.jobs.listJobs(user.userId, input);
  }

  @Get(':id')
  getJob(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(jobParamsSchema, params);
    return this.jobs.getJob(user.userId, input.id);
  }

  @Post(':id/cancel')
  cancelJob(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(jobParamsSchema, params);
    return this.jobs.cancelJob(user.userId, input.id);
  }

  @Post(':id/retry')
  retryJob(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(jobParamsSchema, params);
    return this.jobs.retryJob(user.userId, input.id);
  }
}
