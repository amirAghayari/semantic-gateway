import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { Logger } from "nestjs-pino";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { ConfigService } from "@nestjs/config";
import type { NextFunction, Request, Response } from "express";
import { AppModule } from "./app.module.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  const config = app.get(ConfigService);
  const trustProxy = parseTrustProxy(
    config.get<string | number>("TRUST_PROXY"),
  );
  if (trustProxy !== false) {
    app.getHttpAdapter().getInstance().set("trust proxy", trustProxy);
  }
  const secureHeaders = helmet();
  const docsHeaders = helmet({ contentSecurityPolicy: false });
  app.use((request: Request, response: Response, next: NextFunction) => {
    const middleware = request.path.startsWith("/docs")
      ? docsHeaders
      : secureHeaders;
    middleware(request, response, next);
  });
  const configuredOrigins = config
    .get<string>("CORS_ORIGINS", "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const appOrigin = config.get<string>("APP_URL");
  if (configuredOrigins.length === 0 && appOrigin) {
    configuredOrigins.push(new URL(appOrigin).origin);
  }
  app.enableCors({
    origin: configuredOrigins.length > 0 ? configuredOrigins : false,
    credentials: true,
  });
  app.use(cookieParser());
  app.setGlobalPrefix("api");
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  const swaggerEnabled = config.get<boolean>("SWAGGER_ENABLED", true);
  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("AI-Powered Semantic Gateway API")
      .setDescription("The smart LLM gateway with pgvector semantic caching")
      .setVersion("1.0")
      .addBearerAuth()
      .addApiKey({ type: "apiKey", name: "x-api-key", in: "header" }, "api-key")
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup("docs", app, document);
  }

  app.enableShutdownHooks();
  const port = config.get<number>("PORT", 3000);
  await app.listen(port, "0.0.0.0");
  app.get(Logger).log(`Application listening on port ${port}`, "Bootstrap");
}

function parseTrustProxy(value: unknown): number | false {
  if (
    value === undefined ||
    value === null ||
    value === "" ||
    value === false ||
    value === "false"
  ) {
    return false;
  }
  if (value === true || value === "true") return 1;
  const hops = Number(value);
  return Number.isSafeInteger(hops) && hops >= 0 ? hops : false;
}

void bootstrap();
