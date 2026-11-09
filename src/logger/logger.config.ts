import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { stdSerializers } from "pino";
import type { Params } from "nestjs-pino";

const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function sanitizeUrl(url: string | undefined): string | undefined {
  if (!url) return url;
  return url.replace(
    /([?&](?:token|access_token|refresh_token|reset_token)=)[^&]+/gi,
    "$1[REDACTED]",
  );
}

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
          "res.headers.set-cookie",
          "req.body.password",
          "req.body.newPassword",
          "req.body.currentPassword",
          "req.body.token",
          "req.body.refreshToken",
          "req.body.apiKey",
          "password",
          "*.password",
          "passwordHash",
          "*.passwordHash",
          "tokenHash",
          "*.tokenHash",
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
      serializers: {
        req: (request: unknown) => {
          const serialized = stdSerializers.req(
            request as never,
          ) as unknown as Record<string, unknown> & { url?: string };
          if (typeof serialized.url === "string") {
            serialized.url = sanitizeUrl(serialized.url);
          }
          return serialized;
        },
      },
      customLogLevel: (_request, response, error) => {
        if (error || response.statusCode >= 500) return "error";
        if (response.statusCode >= 400) return "warn";
        return "info";
      },
      customSuccessMessage: (request, response) =>
        `${request.method} ${sanitizeUrl(request.url)} completed with ${response.statusCode}`,
      customErrorMessage: (request, response, error) =>
        `${request.method} ${sanitizeUrl(request.url)} failed with ${response.statusCode}: ${error.message}`,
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
