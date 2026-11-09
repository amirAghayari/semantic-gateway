import { Inject, Injectable } from "@nestjs/common";
import {
  REQUEST_LOG_REPOSITORY,
  type CreateRequestLogInput,
  type IRequestLogRepository,
} from "../interfaces/request-log.repository.interface.js";

@Injectable()
export class RequestLogService {
  constructor(
    @Inject(REQUEST_LOG_REPOSITORY)
    private readonly repository: IRequestLogRepository,
  ) {}

  write(data: CreateRequestLogInput): Promise<void> {
    return this.repository.create(data);
  }
}
