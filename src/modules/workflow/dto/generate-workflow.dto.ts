import { IsString, MaxLength, MinLength } from 'class-validator';

export class GenerateWorkflowDto {
  /** The process to automate, in plain English. */
  @IsString()
  @MinLength(10, { message: 'Describe the process in at least a sentence' })
  @MaxLength(2000)
  description: string;
}
