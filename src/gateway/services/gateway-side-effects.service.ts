import { Injectable } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";
import { RequestLogService } from "../logging/request-log.service.js";

/** Owns non-critical persistence so its failures cannot change a gateway result. */
@Injectable()
export class GatewaySideEffectsService {
  constructor(
    private readonly requestLogService: RequestLogService,
    private readonly logger: PinoLogger,
  ) {}

  async writeRequestLogBestEffort(
    operation: string,
    data: Parameters<RequestLogService["write"]>[0],
  ): Promise<void> {
    try {
      await this.requestLogService.write(data);
    } catch (error) {
      this.logger.error(
        {
          err: error,
          operation,
          apiKeyId: data.apiKeyId,
          promptHash: data.promptHash,
        },
        "Request log persistence failed; returning gateway response",
      );
    }
  }

  /** Run independent cache/bookkeeping writes and report failures individually. */
  async persistBestEffort(
    operation: string,
    tasks: Array<[name: string, task: () => Promise<unknown>]>,
  ): Promise<void> {
    const results = await Promise.allSettled(
      tasks.map(([, task]) => {
        try {
          return Promise.resolve(task());
        } catch (error) {
          return Promise.reject(error);
        }
      }),
    );
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        this.logger.warn(
          { err: result.reason, task: tasks[index][0], operation },
          "Non-critical gateway persistence failed",
        );
      }
    });
  }
}
