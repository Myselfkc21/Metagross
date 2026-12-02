import {
  ArgumentsHost,
  CallHandler,
  Catch,
  ExceptionFilter,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { Observable, map } from 'rxjs';

/**
 * Every JSON response has the same shape:
 *
 *   success: { success: true,  message, data }
 *   failure: { success: false, message, statusCode, errors? }
 */
export interface ApiResponse<T> {
  success: true;
  message: string;
  data: T;
}

const RESPONSE_MESSAGE = 'response_message';

/** Sets the human-readable `message` for a successful response. */
export const ResponseMessage = (message: string) =>
  SetMetadata(RESPONSE_MESSAGE, message);

@Injectable()
export class ResponseEnvelopeInterceptor<T> implements NestInterceptor<
  T,
  ApiResponse<T> | T
> {
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiResponse<T> | T> {
    const message =
      this.reflector.get<string>(RESPONSE_MESSAGE, context.getHandler()) ??
      'OK';

    return next.handle().pipe(
      map((data) => {
        // Handlers that write to the response directly (e.g. SSE) return nothing.
        if (context.switchToHttp().getResponse<Response>().headersSent) {
          return data;
        }
        return { success: true as const, message, data };
      }),
    );
  }
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (response.headersSent) return;

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errors: string[] | undefined;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object' && 'message' in body) {
        const raw = (body as { message: string | string[] }).message;
        // ValidationPipe reports a list of problems; surface them individually.
        if (Array.isArray(raw)) {
          message = 'Validation failed';
          errors = raw;
        } else {
          message = raw;
        }
      }
    } else {
      this.logger.error(
        `Unhandled error on ${request.method} ${request.url}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    response.status(statusCode).json({
      success: false,
      statusCode,
      message,
      ...(errors ? { errors } : {}),
    });
  }
}
