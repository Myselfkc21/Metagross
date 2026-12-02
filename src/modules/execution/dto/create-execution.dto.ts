import { IsInt, IsNotEmpty, IsPositive, IsString } from 'class-validator';

export class CreateExecutionDto {
  /** Id of the workflow to run. */
  @IsInt()
  @IsPositive()
  workflowId: number;

  /** Task given to every root agent of the workflow. */
  @IsString()
  @IsNotEmpty()
  input: string;
}
