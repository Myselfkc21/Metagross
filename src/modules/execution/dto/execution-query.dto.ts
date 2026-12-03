import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsPositive } from 'class-validator';
import { PaginationQueryDto } from '../../../common/pagination';
import { ExecutionStatus } from '../../../common/status';

export class ExecutionQueryDto extends PaginationQueryDto {
  /** Only executions of this workflow. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  workflowId?: number;

  /** Only executions in this status. */
  @IsOptional()
  @IsEnum(ExecutionStatus)
  status?: ExecutionStatus;
}
