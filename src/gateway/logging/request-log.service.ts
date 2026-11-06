import { Inject, Injectable } from "@nestjs/common";
import {
  GATEWAY_REPOSITORY,
  type IGatewayRepository,
} from "../interfaces/gateway.repository.interface.js";

@Injectable()
export class RequestLogService {
  constructor(
    @Inject(GATEWAY_REPOSITORY) private readonly repository: IGatewayRepository,
  ) {}

  write(
    data: Parameters<IGatewayRepository["createRequestLog"]>[0],
  ): Promise<void> {
    return this.repository.createRequestLog(data);
  }
}
