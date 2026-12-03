import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ApprovalDecisionDto {
  @IsIn(['approve', 'reject'])
  decision: 'approve' | 'reject';

  /** Optional note. On approval it is passed downstream with the content. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
