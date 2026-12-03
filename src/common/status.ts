/** Lifecycle of a whole workflow run. */
export enum ExecutionStatus {
  Pending = 'pending',
  Running = 'running',
  /** Paused at one or more approval steps until a person decides. */
  AwaitingApproval = 'awaiting_approval',
  Completed = 'completed',
  Failed = 'failed',
  /** Cancelled by a user, or rejected at an approval step. */
  Cancelled = 'cancelled',
}

/** Lifecycle of one node within a run. */
export enum AgentStatus {
  Queued = 'queued',
  Running = 'running',
  AwaitingApproval = 'awaiting_approval',
  Completed = 'completed',
  Failed = 'failed',
  /** An approval step that a person rejected. */
  Rejected = 'rejected',
  /** Never ran because the execution ended first. */
  Skipped = 'skipped',
}

/** Statuses in which an execution can still make progress. */
export const ACTIVE_EXECUTION_STATUSES = [
  ExecutionStatus.Pending,
  ExecutionStatus.Running,
  ExecutionStatus.AwaitingApproval,
];
