import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateImprovementDto {
  @IsInt()
  @IsPositive()
  workflowId: number;

  /**
   * Runs to learn from. Omit to use recent runs that were rated down or
   * rejected at an approval step.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @Type(() => Number)
  @IsInt({ each: true })
  executionIds?: number[];

  /** Extra guidance, used when a run has no written feedback. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
