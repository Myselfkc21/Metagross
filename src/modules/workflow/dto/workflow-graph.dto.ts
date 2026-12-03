import { Type } from 'class-transformer';
import {
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type OpenAI from 'openai';

/**
 * Graph validation is deliberately lenient about *content* (a node may have an
 * empty prompt while it is still being edited on the canvas) but strict about
 * *structure* (ids, edges, no cycles). Content is checked when an execution
 * starts. Unknown properties, such as the editor's `position`, are preserved.
 */
export class WorkflowNodeDto {
  /** Unique id of the node within the graph. */
  @IsString()
  @IsNotEmpty()
  id: string;

  /**
   * Node kind: `"agent"` (default) runs an LLM; `"approval"` pauses the run
   * until a person approves or rejects the upstream output.
   */
  @IsOptional()
  @IsString()
  type?: string;

  /** Display name shown in the editor and in downstream context. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;

  /** System prompt for an agent node. Required to execute the workflow. */
  @IsOptional()
  @IsString()
  prompt?: string;

  /** OpenAI model override for this node. Defaults to OPENAI_MODEL. */
  @IsOptional()
  @IsString()
  model?: string;

  /**
   * Tools the agent may call, in OpenAI function-tool format. Only tools
   * listed by `GET /tools` can be executed.
   */
  @IsOptional()
  @IsArray()
  tools?: OpenAI.Chat.Completions.ChatCompletionTool[];

  [extra: string]: unknown;
}

export class WorkflowEdgeDto {
  /** Id of the upstream node. */
  @IsString()
  @IsNotEmpty()
  source: string;

  /** Id of the downstream node, which receives the source's output. */
  @IsString()
  @IsNotEmpty()
  target: string;

  [extra: string]: unknown;
}

export class WorkflowGraphDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowNodeDto)
  nodes: WorkflowNodeDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowEdgeDto)
  edges: WorkflowEdgeDto[];
}

export type WorkflowGraph = WorkflowGraphDto;
export type WorkflowNode = WorkflowNodeDto;

/**
 * Approval (human-in-the-loop) nodes. `"hitl"` is accepted for workflows
 * saved by earlier versions of the editor.
 */
export function isApprovalNode(node: Pick<WorkflowNode, 'type'>): boolean {
  const type = node.type?.toLowerCase();
  return type === 'approval' || type === 'hitl';
}

export function nodeLabel(node: Pick<WorkflowNode, 'id' | 'label'>): string {
  return node.label?.trim() || node.id;
}
