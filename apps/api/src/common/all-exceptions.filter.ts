import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from '@nestjs/common';
import { AppError, type ErrorCode } from '@mintiny/core';
import type { ArgumentsHost } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { captureException } from '../observability/sentry';

function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'VALIDATION_ERROR';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    case HttpStatus.SERVICE_UNAVAILABLE:
      return 'DEPENDENCY_UNAVAILABLE';
    default:
      return 'INTERNAL_ERROR';
  }
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred';
    let details: Record<string, unknown> | undefined;

    if (exception instanceof AppError) {
      status = exception.httpStatus;
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof ZodError) {
      status = HttpStatus.BAD_REQUEST;
      code = 'VALIDATION_ERROR';
      message = 'The request payload is invalid';
      details = exception.flatten() as unknown as Record<string, unknown>;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = codeForStatus(status);
      const payload = exception.getResponse();
      if (typeof payload === 'string') {
        message = payload;
      } else if (payload && typeof payload === 'object') {
        const record = payload as Record<string, unknown>;
        if (Array.isArray(record.message)) message = record.message.join(', ');
        else if (typeof record.message === 'string') message = record.message;
        else message = exception.message;
      } else {
        message = exception.message;
      }
    } else {
      captureException(exception);
      this.logger.error(
        `${request.method} ${request.originalUrl} -> 500 (${request.id ?? 'no-request-id'})`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    if (status >= 500 && !(exception instanceof AppError)) {
      message = 'An unexpected error occurred';
    }

    response.status(status).json({
      error: {
        code,
        message,
        details,
        requestId: request.id,
      },
    });
  }
}
