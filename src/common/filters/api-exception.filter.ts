import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
} from "@nestjs/common";
import { Logger } from "nestjs-pino";
import { GatewayRateLimitException } from "../errors/gateway-rate-limit.exception.js";

interface RequestWithId {
  id?: string;
  method: string;
  url: string;
  originalUrl?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface HttpResponse {
  headersSent: boolean;
  status(code: number): HttpResponse;
  setHeader(name: string, value: string | number): void;
  json(body: ErrorBody): void;
}

interface ErrorBody {
  success: false;
  error: {
    statusCode: number;
    code: string;
    message: string | string[];
    details?: unknown;
  };
  meta: {
    timestamp: string;
    path: string;
    requestId: string | null;
  };
}

// The @Catch() decorator allows this filter to catch all exceptions
// thrown during HTTP request processing and handle them centrally.
// The catch method determines the appropriate status code, logs the
// exception, builds a standardized error response, and sends it back
// to the client with the necessary headers.
@Catch()
@Injectable()
export class ApiExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<RequestWithId>();
    const response = http.getResponse<HttpResponse>();
    const isHttpException = exception instanceof HttpException;
    // Determine the appropriate HTTP status code and response body based on the exception type.
    const statusCode = isHttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    const exceptionResponse = isHttpException ? exception.getResponse() : null;
    const body =
      typeof exceptionResponse === "object" && exceptionResponse !== null
        ? (exceptionResponse as Record<string, unknown>)
        : undefined;

    // Never expose unexpected exception messages or stack traces to clients.
    const message = isHttpException
      ? this.getPublicMessage(exception, body)
      : "Internal server error";
    const code =
      typeof body?.error === "string"
        ? this.toCode(body.error)
        : this.statusCodeToCode(statusCode);
    const requestId = request.id ?? this.getRequestId(request);

    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        {
          err: exception,
          requestId,
          method: request.method,
          path: request.originalUrl ?? request.url,
          statusCode,
        },
        "Unhandled request exception",
      );
    } else {
      this.logger.warn(
        {
          requestId,
          method: request.method,
          path: request.originalUrl ?? request.url,
          statusCode,
          code,
        },
        "Request rejected",
      );
    }

    const errorBody: ErrorBody = {
      success: false,
      error: {
        statusCode,
        code,
        message,
        ...(body?.details === undefined ? {} : { details: body.details }),
      },
      meta: {
        timestamp: new Date().toISOString(),
        path: request.originalUrl ?? request.url,
        requestId: requestId ?? null,
      },
    };

    if (!response.headersSent) {
      response.setHeader("Cache-Control", "no-store");
      if (exception instanceof GatewayRateLimitException) {
        response.setHeader("Retry-After", String(exception.retryAfterSeconds));
        response.setHeader("RateLimit-Limit", String(exception.limit));
        response.setHeader("RateLimit-Remaining", String(exception.remaining));
        response.setHeader(
          "RateLimit-Reset",
          String(exception.retryAfterSeconds),
        );
      }
      response.status(statusCode).json(errorBody);
    }
  }

  private getPublicMessage(
    exception: HttpException,
    body: Record<string, unknown> | undefined,
  ): string | string[] {
    const message = body?.message;
    if (typeof message === "string" || Array.isArray(message)) {
      return message as string | string[];
    }
    return exception.message || "Request failed";
  }

  private getRequestId(request: RequestWithId): string | undefined {
    const value = request.headers["x-request-id"];
    return Array.isArray(value) ? value[0] : value;
  }

  private toCode(error: string): string {
    return error
      .trim()
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toUpperCase();
  }

  private statusCodeToCode(statusCode: number): string {
    const knownCodes: Record<number, string> = {
      400: "BAD_REQUEST",
      401: "UNAUTHORIZED",
      403: "FORBIDDEN",
      404: "NOT_FOUND",
      405: "METHOD_NOT_ALLOWED",
      409: "CONFLICT",
      410: "GONE",
      422: "UNPROCESSABLE_ENTITY",
      429: "TOO_MANY_REQUESTS",
      500: "INTERNAL_SERVER_ERROR",
      502: "BAD_GATEWAY",
      503: "SERVICE_UNAVAILABLE",
      504: "GATEWAY_TIMEOUT",
    };

    return knownCodes[statusCode] ?? `HTTP_${statusCode}`;
  }
}
