import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { map, type Observable } from "rxjs";

interface RequestWithId {
  id?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta: {
    timestamp: string;
    requestId: string | null;
  };
}

@Injectable()
export class ApiResponseInterceptor<T> implements NestInterceptor<
  T,
  ApiSuccessResponse<T> | T
> {
  // Intercepts incoming requests and transforms successful responses
  // into a standardized format containing the response data,
  // timestamp, and request ID.
  intercept(
    context: ExecutionContext,
    // CallHandler provides access to the next handler in the request pipeline.
    // It allows the interceptor to continue request execution and transform
    // the handler's response before sending it back to the client.
    next: CallHandler<T>,
  ): Observable<ApiSuccessResponse<T> | T> {
    const request = context.switchToHttp().getRequest<RequestWithId>();
    return next.handle().pipe(
      map((data) => {
        // 204 responses must not have a body.
        if (
          context.switchToHttp().getResponse<{ statusCode: number }>()
            .statusCode === 204
        ) {
          return data;
        }

        const rawRequestId = request.id ?? request.headers["x-request-id"];
        const requestId = Array.isArray(rawRequestId)
          ? rawRequestId[0]
          : rawRequestId;

        return {
          success: true,
          data,
          meta: {
            timestamp: new Date().toISOString(),
            requestId: requestId ?? null,
          },
        };
      }),
    );
  }
}
