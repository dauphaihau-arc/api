import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import {
  HealthCheckResponseDto,
  HealthLiveResponseDto,
} from './health-check.response.dto';
import { HealthService } from './health.service';
import type { HealthCheckResult } from './health.service';

/**
 * Operational probes.
 *
 * `live` is the only route browser clients may call. It answers from the
 * process itself, so waking a cold instance costs one request and no
 * dependency checks, and it stays throttled like every other public route.
 *
 * `health` and `ready` remain for orchestrators and load balancers. They are
 * exempt from throttling because probes are polled on a fixed schedule, and
 * they withhold failure details outside development because the route answers
 * unauthenticated callers.
 */
@Controller('health')
@ApiTags('Health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check service liveness',
    description:
      'Answers from the running process without checking dependencies. Safe for browser clients to call when waking a cold backend.',
  })
  @ApiOkResponse({
    type: HealthLiveResponseDto,
  })
  getLiveness(): HealthLiveResponseDto {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
    };
  }

  @Get()
  @SkipThrottle()
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check service health',
    description: 'Runs database, storage, and catalog connectivity checks.',
  })
  @ApiOkResponse({
    type: HealthCheckResponseDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'One or more health checks failed.',
    type: HealthCheckResponseDto,
  })
  async getHealth() {
    const result = await this.healthService.check();

    if (result.status === 'error') {
      throw new ServiceUnavailableException(this.toProbeResponse(result));
    }

    return this.toProbeResponse(result);
  }

  @Get('ready')
  @SkipThrottle()
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check service readiness',
    description: 'Runs database, storage, catalog, Redis, and queue readiness checks.',
  })
  @ApiOkResponse({
    type: HealthCheckResponseDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'One or more readiness checks failed.',
    type: HealthCheckResponseDto,
  })
  async getReadiness() {
    const result = await this.healthService.checkReadiness();

    if (result.status === 'error') {
      throw new ServiceUnavailableException(this.toProbeResponse(result));
    }

    return this.toProbeResponse(result);
  }

  /**
   * Failure details name infrastructure and carry raw driver messages. These
   * routes answer unauthenticated callers, so production exposes only the
   * component status; operators read the causes from the log pipeline.
   */
  private toProbeResponse(result: HealthCheckResult): HealthCheckResponseDto {
    const includeDetails = process.env.NODE_ENV !== 'production';

    return {
      status: result.status,
      timestamp: result.timestamp,
      components: includeDetails
        ? result.components
        : {
          db: { status: result.components.db.status },
          storage: { status: result.components.storage.status },
          catalog: { status: result.components.catalog.status },
          ...(result.components.redis
            ? { redis: { status: result.components.redis.status } }
            : {}),
          ...(result.components.queue
            ? { queue: { status: result.components.queue.status } }
            : {}),
        },
    };
  }
}
