import { HttpException, HttpStatus } from "@nestjs/common";

export class GatewayRateLimitException extends HttpException {
  constructor(
    message: string,
    public readonly retryAfterSeconds: number,
    public readonly limit: number,
    public readonly remaining: number,
  ) {
    super(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}
