import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Env } from '@mintiny/config';
import type { Response } from 'express';
import { ENV } from '../config/env';
import { HealthService } from './health.service';

@Controller()
export class HealthController {
  constructor(
    private readonly health: HealthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('health')
  async check(@Res({ passthrough: true }) response: Response) {
    const report = await this.health.check();
    response.status(report.httpStatus);
    return report.body;
  }

  @Get('metrics')
  metrics(@Res({ passthrough: true }) response: Response): string {
    if (!this.env.METRICS_ENABLED) {
      response.status(404);
      return 'metrics disabled';
    }

    response.type('text/plain; version=0.0.4');
    return [
      '# HELP mintiny_up Whether the API process is running.',
      '# TYPE mintiny_up gauge',
      'mintiny_up 1',
      '# HELP mintiny_uptime_seconds Process uptime in seconds.',
      '# TYPE mintiny_uptime_seconds gauge',
      `mintiny_uptime_seconds ${process.uptime().toFixed(0)}`,
      '# HELP mintiny_scheduler_always_on Whether scheduling is guaranteed by an always-on host.',
      '# TYPE mintiny_scheduler_always_on gauge',
      `mintiny_scheduler_always_on ${this.env.SCHEDULER_HOST_MODE === 'always_on' ? 1 : 0}`,
      '',
    ].join('\n');
  }
}
