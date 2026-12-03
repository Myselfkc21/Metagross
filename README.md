# Metagross

**Multi-agent LLM workflows that improve themselves from human feedback.**

You describe a workflow as a graph. Each node is either an **agent** (an LLM with instructions and, optionally, tools) or an **approval step** where a person reviews the work so far. Each edge passes one step's output to the next. Metagross validates the graph, runs every step as soon as its dependencies finish, pauses at approval steps, and streams every status change to the client over Server-Sent Events.

When a result is wrong, **Autopilot** closes the loop: it finds the agent responsible, rewrites its instructions, and proves the fix by replaying the failing input before anything changes.

This repository is the backend (NestJS). The web app, with its visual workflow editor and live run view, is in [Metagross-frontend](https://github.com/Myselfkc21/Metagross-frontend).

![Autopilot: the diagnosis, the proposed fix as a diff, and the evidence from re-running the failing input](https://raw.githubusercontent.com/Myselfkc21/Metagross-frontend/main/docs/screenshots/autopilot.png)

## Autopilot: self-improving workflows

AI workflows fail quietly: a hallucinated figure, a summary that skips a key risk, an email in the wrong tone. People notice and complain, but fixing it means an expert tracing a chain of agents to find the one at fault, rewriting its prompt, and hoping nothing else breaks. So most teams never close the loop.

Autopilot turns that feedback into a tested, reviewable change:

1. **Feedback.** Someone rates a run with a thumbs down and says what was wrong, or rejects it at an approval step. The rejection note counts as feedback.
2. **Diagnosis.** A model reads the full trace (every step's instructions and output) and names the *earliest* step that introduced the problem, quoting the evidence.
3. **Fix.** It rewrites that step's instructions (at most two steps), keeping what worked and adding specific guidance. The change is stored as a before/after diff with a rationale.
4. **Proof.** Each failing input is replayed against the proposed workflow as a sandboxed **trial run** on the real engine; approval steps pass automatically, and trial runs stay out of normal history. When the trials finish, an impartial judge model scores the original and new outputs against the feedback. It sees them as "A" and "B" in random order, to counter the known position bias of LLM judges, and a one-point difference counts as noise.
5. **Decision.** The user sees the root cause, the diff, per-input scores, the judge's reasoning and the cost difference, then applies the change in one click. Applying supersedes other pending suggestions for that workflow, and an applied change can be reverted.

Design notes:

- The pipeline is resilient to restarts. Judging is triggered by "execution finished" events, and checked again whenever the improvement is read; a status-guarded update ensures exactly one caller judges.
- Diagnosis and judging use strict JSON-schema outputs. Proposed edits that name unknown steps, approval steps or unchanged prompts are discarded, and the improvement fails cleanly if nothing valid remains.
- Each run stores a snapshot of the graph it executed, so history stays accurate after a workflow changes, and trials can run a proposed graph without saving it.

```
          ┌──────────┐
     ┌───▶│ research │───┐
┌────┴─┐  └──────────┘   │   ┌────────┐   ┌───────────┐
│ plan │                 ├──▶│ review │──▶│ summarize │   research and critique run in parallel;
└────┬─┘  ┌──────────┐   │   └────────┘   └───────────┘   the run pauses at "review" for a person
     └───▶│ critique │───┘    approval
          └──────────┘
```

## Features

- **DAG validation.** Rejects duplicate ids, dangling edges, self-loops and cycles (reporting the cycle path) when a workflow is saved, and checks prompts and tools before a run starts.
- **Parallel execution.** Independent agents run concurrently on a BullMQ worker pool. A step that depends on several others runs exactly once, after all of them finish, even when they finish at the same moment.
- **Human approval steps.** The run pauses and shows the reviewer what would flow on. Approving resumes the run and passes the reviewer's note downstream; rejecting cancels it.
- **Tool calling.** Agents run an OpenAI tool-calling loop with a cap on rounds. Tools live in a registry (`GET /tools`), and bad tool arguments are reported back to the model instead of crashing the run.
- **Per-step models.** Each agent can set its own `model`. Otherwise it uses `OPENAI_MODEL`.
- **Live updates.** `GET /stream/:id` sends a snapshot on connect, then every step and execution transition. Events go through Redis pub/sub, so streaming works with any number of app instances.
- **Failure handling and cancellation.** A failing step fails the run and records why; nothing downstream is scheduled. Users can cancel a run. Steps that never got to run are marked `skipped`, and queued jobs for a finished run are dropped without calling the model.
- **AI workflow generator.** Describe a business process in plain English and get a validated workflow back: agents, parallel branches and approval checkpoints. The model replies in a strict JSON schema; invalid designs (for example, ones with cycles) are sent back with the errors for one retry.
- **Cost and usage analytics.** Tokens and an estimated cost are recorded for every step (from a model price table) and rolled up per run. `GET /analytics` reports spend over time, cost per workflow, model mix, success rates and approval metrics.
- **Accounts.** Google sign-in (ID tokens verified server-side, then a Metagross JWT); every workflow and run is private to its owner. A shared **demo account** with sample workflows lets visitors try the product without signing up.
- **Daily quotas.** Runs and AI generations count against a per-user daily limit in Redis, with a lower limit for the demo account, so a public deployment can't drain the OpenAI account.
- **Operational basics.** Validated config, a consistent JSON response shape, a `/health` endpoint, Swagger docs at `/api`, and graceful shutdown.

## Quick start

Requirements: Node 20+, and Docker (for MySQL and Redis).

```bash
npm install
cp .env.example .env          # set OPENAI_API_KEY and JWT_SECRET (openssl rand -hex 32)
docker compose up -d          # MySQL 8 + Redis 7
npm run migration:run
npm run start:dev
```

Open <http://localhost:3000/api> for interactive API docs, or run the [web app](https://github.com/Myselfkc21/Metagross-frontend) against it.

To run the API in Docker as well: `docker compose --profile app up -d --build`.

## Usage

Every endpoint except sign-in, `/templates` and `/health` needs a bearer token. The quickest way to get one locally is the demo account:

```bash
TOKEN=$(curl -s -X POST localhost:3000/auth/demo | jq -r .data.accessToken)
AUTH="Authorization: Bearer $TOKEN"
```

**1. Create a workflow** (or let AI design one with `POST /workflow/generate {"description": "…"}`)

```bash
curl -X POST localhost:3000/workflow -H "$AUTH" -H 'Content-Type: application/json' -d '{
  "name": "Launch announcement",
  "graph": {
    "nodes": [
      { "id": "draft",  "label": "Drafter", "prompt": "Write a first draft for the request." },
      { "id": "review", "label": "Editor review", "type": "approval" },
      { "id": "polish", "label": "Polisher", "prompt": "Polish the approved draft.", "model": "gpt-4o-mini" }
    ],
    "edges": [
      { "source": "draft", "target": "review" },
      { "source": "review", "target": "polish" }
    ]
  }
}'
```

Nodes and edges may carry extra fields, such as the editor's `position`. They are stored and returned unchanged.

**2. Run it**

```bash
curl -X POST localhost:3000/execution/execute -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{ "workflowId": 1, "input": "Announce our v1 launch to developers" }'
```

Root steps receive `input`. Every other step receives `input` plus the output of the steps it depends on.

**3. Watch it**

```bash
curl -N "localhost:3000/stream/1?access_token=$TOKEN"   # EventSource can't set headers
```

```
data: {"type":"snapshot","status":"connected","execution":{"id":1,"status":"running","agents":[...]}}
data: {"type":"agent","executionId":1,"agentId":"draft","status":"completed","output":"..."}
data: {"type":"agent","executionId":1,"agentId":"review","status":"awaiting_approval","output":"..."}
data: {"type":"execution","executionId":1,"status":"awaiting_approval"}
```

**4. Approve (or reject) the review step**

```bash
curl -X POST localhost:3000/execution/1/approvals/review -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{ "decision": "approve", "comment": "Mention that it is open source." }'
```

## API

| Method   | Path                                   | Description                                         |
| -------- | -------------------------------------- | --------------------------------------------------- |
| `GET`    | `/auth/config`                         | Sign-in options (Google client id, demo enabled)    |
| `POST`   | `/auth/google`                         | Exchange a Google ID token for an access token      |
| `POST`   | `/auth/demo`                           | Sign in to the shared demo account                  |
| `GET`    | `/auth/me`                             | Current user and remaining daily quota              |
| `GET`    | `/templates`                           | Starter workflow templates                          |
| `POST`   | `/workflow/generate`                   | Design a workflow from a plain-English description  |
| `POST`   | `/workflow`                            | Create a workflow                                   |
| `GET`    | `/workflow?page&limit`                 | List workflows                                      |
| `GET`    | `/workflow/:id`                        | Get a workflow                                      |
| `PATCH`  | `/workflow/:id`                        | Update name, description and/or graph               |
| `DELETE` | `/workflow/:id`                        | Delete a workflow and its executions                |
| `POST`   | `/execution/execute`                   | Start an execution                                  |
| `GET`    | `/execution?page&limit&workflowId&status` | List executions, optionally filtered             |
| `GET`    | `/execution/:id`                       | Get an execution with every step's status/output    |
| `POST`   | `/execution/:id/approvals/:stepId`     | Approve or reject a step waiting for approval       |
| `POST`   | `/execution/:id/cancel`                | Cancel a running execution                          |
| `POST`   | `/execution/:id/feedback`              | Rate a result (`1` / `-1`) with a comment           |
| `POST`   | `/improvements`                        | Ask Autopilot to fix a workflow from feedback       |
| `GET`    | `/improvements[?workflowId]`           | List improvements                                   |
| `GET`    | `/improvements/:id`                    | Diagnosis, proposed diff and evidence               |
| `POST`   | `/improvements/:id/apply` · `/revert` · `/dismiss` | Decide on a tested improvement        |
| `GET`    | `/stream/:id`                          | Live updates (SSE)                                  |
| `GET`    | `/tools`                               | Tools agents can use                                |
| `GET`    | `/analytics?days=7\|30\|90`             | Spend, tokens, outcomes, cost per workflow and model, approval metrics |
| `GET`    | `/health`                              | MySQL and Redis status (503 if either is down)      |

Responses share one shape:

```jsonc
{ "success": true,  "message": "Workflow created successfully", "data": { ... } }
{ "success": false, "statusCode": 400, "message": "Validation failed",
  "errors": ["Graph contains a cycle: a -> b -> a"] }
```

**Statuses**

| Execution | Step |
| --- | --- |
| `pending`, `running`, `awaiting_approval`, `completed`, `failed`, `cancelled` | `queued`, `running`, `awaiting_approval`, `completed`, `failed`, `rejected`, `skipped` |

## How it works

```
POST /execution/execute
        │  validate graph, persist execution + one row per step
        ▼
 OrchestratorService ── enqueue ready agents ──▶ BullMQ queue ──▶ AgentProcessor (N workers)
   │    ▲                                                              │ OpenAI tool-calling loop
   │    └──────────── onAgentCompleted / onAgentFailed ◀───────────────┘
   │          store output, enqueue steps whose dependencies are done,
   │          persist status to MySQL, publish event
   │
   ├── approval step ready → status awaiting_approval, wait for POST …/approvals/:stepId
   ▼
 Redis pub/sub ──▶ StreamService on every instance ──▶ SSE clients
```

- **MySQL** holds durable records: workflows, executions, and per-step results.
- **Redis** holds in-flight state (dependency map, completed and enqueued sets, step outputs), which expires after `EXECUTION_STATE_TTL_SECONDS`. It also hosts the job queue and the event fan-out.
- An atomic `SADD` on the "enqueued" set guarantees each step is scheduled once. Status-guarded `UPDATE`s guarantee an execution finishes once and an approval is decided once.

### Adding a tool

Add an `AgentTool` (an OpenAI function definition plus an `execute` function) to [`src/service/agent/tools.ts`](src/service/agent/tools.ts). It then shows up in `GET /tools` and in the editor's tool picker. `get_weather` is a demo tool that returns canned data.

## Configuration

All settings are environment variables, validated at startup. See [`.env.example`](.env.example) for the full list with defaults. The required ones are `DATABASE_USER`, `DATABASE_NAME`, `OPENAI_API_KEY` and `JWT_SECRET` (32+ characters; `openssl rand -hex 32`).

### Setting up Google sign-in

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an **OAuth client ID** of type **Web application**.
2. Under **Authorized JavaScript origins**, add every origin the web app is served from, e.g. `http://localhost:5173` and your production frontend URL. No redirect URIs are needed; the app uses Google's popup flow.
3. Set `GOOGLE_CLIENT_ID` on the API to the new client id. The web app reads it from `GET /auth/config`, so the frontend needs no extra configuration.

Without `GOOGLE_CLIENT_ID`, the sign-in page offers only the demo account (set `DEMO_ENABLED=false` to turn that off too). New Google accounts start with one workflow per template.

### Model prices

Costs are estimates from the list prices in [`src/service/agent/pricing.ts`](src/service/agent/pricing.ts). Update that table when prices change; models not listed are tracked by tokens only.

## Development

```bash
npm run start:dev        # watch mode
npm test                 # unit tests
npm run lint             # eslint + prettier
npm run typecheck

npm run migration:generate -- src/database/migrations/<name>   # from entity changes
npm run migration:run
npm run migration:revert
```

`scripts/load-test/execution.k6.js` is a [k6](https://k6.io) load test. Every request starts a real execution and spends OpenAI credits:

```bash
BASE_URL=http://localhost:3000 WORKFLOW_ID=1 TOKEN=<access token> npm run load-test
```

### Project layout

```
src/
├── common/          response envelope, error filter, pagination, status enums
├── config/          env validation, TypeORM options, migration data source
├── database/        entities and migrations
├── modules/
│   ├── auth/        Google + demo sign-in, JWT guard, daily quotas
│   ├── workflow/    workflow CRUD and the AI generator endpoint
│   ├── execution/   runs, approvals, cancellation
│   ├── stream/      live updates (SSE)
│   ├── autopilot/   improvement lifecycle: diagnose → trial runs → judge → apply / revert
│   ├── analytics/   spend, reliability and approval metrics
│   ├── templates/   starter workflows
│   └── health/
├── queue/agent/     BullMQ worker that runs one agent per job
├── redis/           Redis clients, key layout, execution event bus
└── service/
    ├── agent/       OpenAI tool-calling loop, tool registry, model pricing
    ├── autopilot/   run tracing, diagnosis and judging prompts, diff application
    ├── generator/   plain-English → validated workflow design
    ├── dag/         graph validation and dependency resolution
    └── orchestrator/ execution lifecycle: scheduling, approvals, usage, cancellation
```

## Roadmap

- **Critic steps** that challenge an agent's output before it flows downstream.
- **Cost-aware routing** that picks a cheaper or stronger model per step automatically, using the cost data already collected.
- **Budgets and alerts**: a monthly spend cap per user or workflow.
- Retrying failed steps, and sharing workflows between users.
