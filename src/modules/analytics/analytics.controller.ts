import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional } from 'class-validator';
import { ResponseMessage } from '../../common/response';
import { CurrentUser, type AuthUser } from '../auth/auth.decorators';
import { AnalyticsService } from './analytics.service';

class AnalyticsQueryDto {
  /** Window size in days, ending today. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([7, 30, 90])
  days: number = 30;
}

@ApiTags('Analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get()
  @ApiOperation({
    summary: 'Usage, cost and reliability over a recent window',
    description:
      'Totals, a daily series, cost per workflow, model mix and approval metrics for the signed-in user.',
  })
  @ResponseMessage('Analytics fetched successfully')
  get(@CurrentUser() user: AuthUser, @Query() query: AnalyticsQueryDto) {
    return this.analytics.get(user.id, query.days);
  }
}
