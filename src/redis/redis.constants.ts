export const REDIS_CLIENT = 'REDIS_CLIENT';
export const REDIS_SUBSCRIBER = 'REDIS_SUBSCRIBER';

/** BullMQ queue that runs individual agents. */
export const AGENT_QUEUE = 'orchestrator';
export const EXECUTE_AGENT_JOB = 'execute-agent';

/** Pub/sub channel that fans execution events out to every app instance. */
export const EXECUTION_EVENTS_CHANNEL = 'execution-events';

/** Redis keys holding the in-flight state of one execution. */
export const executionKeys = (executionId: number) => {
  const base = `execution:${executionId}`;
  return {
    context: `${base}:context`,
    completed: `${base}:completed`,
    enqueued: `${base}:enqueued`,
    output: (agentId: string) => `${base}:agent:${agentId}:output`,
  };
};
