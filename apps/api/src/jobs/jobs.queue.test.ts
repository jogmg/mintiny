import { describe, expect, it } from 'vitest';
import { schedulerJobKeys } from '@mintiny/events';
import { JobsQueue } from './jobs.queue';

describe('scheduler job keys', () => {
  const jobId = '68f0c0ffee';

  it('does not use the BullMQ-reserved colon separator', () => {
    // Regression: the fire entry used `job:<id>`. BullMQ's Job.validateOptions
    // throws "Custom Id cannot contain :" for that id, so the entry was never
    // queued and the job expired with HOST_OFFLINE after reaching `hot`.
    for (const key of Object.values(schedulerJobKeys(jobId))) {
      expect(key).not.toContain(':');
    }
  });

  it('keeps the three phases distinct and scoped to the job', () => {
    const keys = schedulerJobKeys(jobId);

    expect(new Set(Object.values(keys)).size).toBe(3);
    for (const key of Object.values(keys)) {
      expect(key).toContain(jobId);
    }
  });

  it('exposes the shared keys through the producer', () => {
    const keys = schedulerJobKeys(jobId);

    expect(JobsQueue.jobKey(jobId)).toBe(keys.fire);
    expect(JobsQueue.prewarmKey(jobId)).toBe(keys.prewarm);
    expect(JobsQueue.hotKey(jobId)).toBe(keys.hot);
  });
});
