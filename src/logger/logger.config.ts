import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import type { Params } from "nestjs-pino";

const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function loggerModuleOptions(config: ConfigService): Params {
  const environment = config.get<string>("NODE_ENV", "development");
  const isProduction = environment === "production";
  const prettyEnabled =
    !isProduction && config.get<string>("LOG_PRETTY", "true") === "true";

  return {
    pinoHttp: {
      level: config.get<string>("LOG_LEVEL", isProduction ? "info" : "debug"),
      customProps: () => ({
        service: config.get<string>("SERVICE_NAME", "semantic-gateway"),
        environment,
      }),
      messageKey: "message",
      timestamp: true,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "req.headers.set-cookie",
          "req.headers.x-api-key",
          "req.headers.proxy-authorization",
          "password",
          "*.password",
          "accessToken",
          "*.accessToken",
          "refreshToken",
          "*.refreshToken",
          "apiKey",
          "*.apiKey",
          "secret",
          "*.secret",
        ],
        censor: "[REDACTED]",
      },
      genReqId: (request, response) => {
        const incoming = request.headers[REQUEST_ID_HEADER];
        const requestId =
          typeof incoming === "string" && REQUEST_ID_PATTERN.test(incoming)
            ? incoming
            : randomUUID();

        response.setHeader("x-request-id", requestId);
        return requestId;
      },
      customLogLevel: (_request, response, error) => {
        if (error || response.statusCode >= 500) return "error";
        if (response.statusCode >= 400) return "warn";
        return "info";
      },
      customSuccessMessage: (request, response) =>
        `${request.method} ${request.url} completed with ${response.statusCode}`,
      customErrorMessage: (request, response, error) =>
        `${request.method} ${request.url} failed with ${response.statusCode}: ${error.message}`,
      autoLogging: {
        ignore: (request) => request.url === "/api/health",
      },
      ...(prettyEnabled
        ? {
            transport: {
              target: "pino-pretty",
              options: {
                colorize: true,
                singleLine: true,
                translateTime: "SYS:standard",
              },
            },
          }
        : {}),
    },
  };
}
