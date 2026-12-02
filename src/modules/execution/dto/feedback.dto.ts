import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class FeedbackDto {
  /** 1 = the result was good, -1 = it was not. */
  @IsIn([1, -1])
  rating: 1 | -1;

  /** What was wrong (or right). Autopilot uses this to diagnose problems. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
