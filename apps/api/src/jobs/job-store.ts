import {
  Job,
  JobEvent,
  type JobDoc,
  type JobEventDoc,
  type JobFundingSnapshot,
  type JobStatus,
  type TargetSnapshot,
} from '@mintiny/db';
import { AppError, canTransition, isTerminal } from '@mintiny/core';

export interface CreateJobRecordInput {
  userId: string;
  walletIds: string[];
  dropId: string;
  stageId?: string;
  targetSnapshot?: TargetSnapshot;
  mode: JobDoc['mode'];
  runAt?: Date;
  watchWindowSec: number;
  quantity: number;
  maxPriceWei?: string;
  maxTotalWei?: string;
  protectionMode: JobDoc['protectionMode'];
  gasPreset: JobDoc['gasPreset'];
  funding?: JobFundingSnapshot;
  priority: number;
  origin: JobDoc['origin'];
  retryOf?: string;
  idempotencyKey?: string;
}

export interface TransitionOptions {
  patch?: Partial<JobDoc>;
  type?: string;
  level?: JobEventDoc['level'];
  message?: string;
  data?: unknown;
}

/** Mongoose documents expose `toObject`; tests and lean results are already plain. */
function plain<T>(value: T): T {
  const candidate = value as { toObject?: () => T };
  return typeof candidate.toObject === 'function' ? candidate.toObject() : value;
}

export async function appendJobEvent(
  jobId: string,
  type: string,
  level: JobEventDoc['level'] = 'info',
  message?: string,
  data?: unknown,
): Promise<void> {
  const updated = await Job.findOneAndUpdate(
    { _id: jobId },
    { $inc: { eventSeq: 1 } },
    { new: true },
  ).lean<JobDoc>();
  if (!updated) return;

  await JobEvent.create({
    jobId,
    seq: updated.eventSeq,
    type,
    level,
    ...(message ? { message } : {}),
    ...(data !== undefined ? { data } : {}),
  });
}

export async function createJobRecord(input: CreateJobRecordInput): Promise<JobDoc> {
  const job = plain(
    await Job.create({
      ...input,
      status: 'queued' satisfies JobStatus,
      attempts: 0,
      eventSeq: 0,
    }),
  );
  await appendJobEvent(job._id, 'job.created', 'info', 'Job created', {
    mode: input.mode,
    runAt: input.runAt?.toISOString(),
  });
  return job;
}

export async function getJob(jobId: string): Promise<JobDoc | null> {
  return Job.findById(jobId).lean<JobDoc>();
}

export async function getOwnedJob(userId: string, jobId: string): Promise<JobDoc> {
  const job = await Job.findOne({ _id: jobId, userId }).lean<JobDoc>();
  if (!job) throw new AppError('NOT_FOUND', 'Job not found');
  return job;
}

/** How long a dispatcher owns a job before another dispatcher may claim it. */
export const JOB_CLAIM_TTL_MS = 15 * 60_000;

/**
 * Atomically claim a pre-send job. Returns `null` when another dispatcher holds
 * a live claim or the job already left the pre-send states, so concurrent
 * dispatchers and the sweeper cannot double-fire the same job.
 */
export async function claimJob(
  jobId: string,
  owner: string,
  now: Date = new Date(),
): Promise<JobDoc | null> {
  return Job.findOneAndUpdate(
    {
      _id: jobId,
      status: { $in: ['queued', 'scheduled', 'warming', 'waiting', 'hot'] },
      $or: [
        { claimExpiresAt: { $exists: false } },
        { claimExpiresAt: null },
        { claimExpiresAt: { $lte: now } },
      ],
    },
    {
      $set: { claimedBy: owner, claimExpiresAt: new Date(now.getTime() + JOB_CLAIM_TTL_MS) },
      $inc: { attempts: 1 },
    },
    { new: true },
  ).lean<JobDoc>();
}

/**
 * Extend a held claim so a long quote/build phase cannot be stolen by another
 * dispatcher or expired by the sweeper.
 */
export async function refreshJobClaim(
  jobId: string,
  owner: string,
  now: Date = new Date(),
): Promise<boolean> {
  const result = await Job.updateOne(
    { _id: jobId, claimedBy: owner },
    { $set: { claimExpiresAt: new Date(now.getTime() + JOB_CLAIM_TTL_MS) } },
  );
  return result.matchedCount > 0;
}

/** Drop a claim once the job is terminal so the fields do not linger. */
export async function releaseJobClaim(jobId: string, owner: string): Promise<void> {
  await Job.updateOne(
    { _id: jobId, claimedBy: owner },
    { $unset: { claimedBy: '', claimExpiresAt: '' } },
  );
}

/**
 * Persist the quotes built during prewarm. The update is owner-guarded so a
 * dispatcher that lost its claim cannot attach stale quotes to a job another
 * host now owns.
 */
export async function setPrewarmedQuotes(
  jobId: string,
  owner: string,
  quotes: JobDoc['prewarmedQuotes'],
  now: Date = new Date(),
): Promise<boolean> {
  const result = await Job.updateOne(
    { _id: jobId, claimedBy: owner },
    { $set: { prewarmedQuotes: quotes, prewarmedAt: now } },
  );
  return result.matchedCount > 0;
}

/** Drop prewarmed quotes once the job has fired or moved past the hot path. */
export async function clearPrewarmedQuotes(jobId: string): Promise<void> {
  await Job.updateOne({ _id: jobId }, { $unset: { prewarmedQuotes: '', prewarmedAt: '' } });
}

export async function listOwnedJobs(
  userId: string,
  filters: { status?: JobStatus; limit: number },
): Promise<JobDoc[]> {
  return Job.find({
    userId,
    ...(filters.status ? { status: filters.status } : {}),
  })
    .sort({ createdAt: -1 })
    .limit(filters.limit)
    .lean<JobDoc[]>();
}

export async function listJobEvents(jobId: string): Promise<JobEventDoc[]> {
  return JobEvent.find({ jobId }).sort({ seq: 1 }).lean<JobEventDoc[]>();
}

export async function transitionJob(
  jobId: string,
  to: JobStatus,
  options: TransitionOptions = {},
): Promise<JobDoc> {
  const current = await getJob(jobId);
  if (!current) throw new AppError('NOT_FOUND', 'Job not found');
  if (!canTransition(current.status, to)) {
    throw new AppError('CONFLICT', `Illegal job transition: ${current.status} -> ${to}`);
  }

  const patch: Partial<JobDoc> = {
    ...options.patch,
    status: to,
    ...(isTerminal(to) && !options.patch?.finishedAt ? { finishedAt: new Date() } : {}),
  };

  const updated = await Job.findOneAndUpdate(
    { _id: jobId, status: current.status },
    { $set: patch },
    { new: true },
  ).lean<JobDoc>();
  if (!updated) {
    throw new AppError('CONFLICT', 'Job changed state concurrently; reload and retry');
  }

  await appendJobEvent(
    jobId,
    options.type ?? `job.${to}`,
    options.level ?? (to === 'failed' || to === 'expired' ? 'error' : 'info'),
    options.message,
    options.data,
  );
  return updated;
}
