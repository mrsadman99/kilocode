import { randomUUID } from "crypto"
import { eq, sql } from "drizzle-orm"
import { Effect, Schema } from "effect"
import * as Stream from "effect/Stream"
import { Usage, type LLMEvent } from "@opencode-ai/llm"
import * as Log from "@opencode-ai/core/util/log"
import { Database } from "@opencode-ai/core/database/database"
import { SessionTable } from "@opencode-ai/core/session/sql"
import { NonNegativeInt } from "@opencode-ai/core/schema"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { ModelV2 } from "@opencode-ai/core/model"
import { SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import type { Provider } from "@/provider/provider"
import { KiloRoutedModel } from "@/kilocode/session/routed-model"

const log = Log.create({ service: "service-usage" })

/**
 * Service-call usage ledger.
 *
 * "Service" LLM calls (auto title, branch naming, commit message, enhance
 * prompt, project copy, plan followup) run with isolated synthetic sessionIDs
 * and never write step-finish parts, so their tokens and cost used to vanish
 * from session usage. Call sites tag their stream with `service` on
 * `LLM.StreamInput`; `observe` attributes the finished usage to the parent
 * session: one `kilo_service_usage` row per call plus an increment of the
 * parent session row's cost/token counters.
 */
export namespace KiloServiceUsage {
  export const kinds = [
    "title",
    "branch-name",
    "commit-message",
    "enhance-prompt",
    "project-copy",
    "plan-followup",
  ] as const

  export type Kind = (typeof kinds)[number]

  const Tokens = Schema.Struct({
    input: NonNegativeInt,
    output: NonNegativeInt,
    reasoning: NonNegativeInt,
    cache: Schema.Struct({
      read: NonNegativeInt,
      write: NonNegativeInt,
    }),
  })

  export const Entry = Schema.Struct({
    id: Schema.String,
    sessionID: SessionID,
    kind: Schema.String,
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
    variant: Schema.optional(Schema.String),
    steps: NonNegativeInt,
    attempts: NonNegativeInt,
    cost: Schema.Finite,
    tokens: Tokens,
    status: Schema.Literals(["completed", "error"]),
    time: Schema.Struct({
      created: Schema.Number,
      completed: Schema.optional(Schema.Number),
    }),
  })

  export type Entry = typeof Entry.Type

  export const Totals = Schema.Struct({
    calls: NonNegativeInt,
    cost: Schema.Finite,
    tokens: Tokens,
  })

  export const Info = Schema.Struct({
    entries: Schema.Array(Entry),
    totals: Totals,
  })

  export type Info = typeof Info.Type

  /** Structural view of the `LLM.StreamInput` fields the observer needs. */
  export type Input = {
    sessionID: string
    model: Provider.Model
    user?: { model?: { variant?: string } }
    service?: { kind?: string; parentSessionID?: string }
  }

  export type State = {
    steps: number
    cost: number
    tokens: { input: number; output: number; reasoning: number; cache: { read: number; write: number } }
    providerID: string
    modelID: string
    finished: boolean
  }

  export type Draft = {
    id: string
    sessionID: string
    kind: string
    providerID: string
    modelID: string
    variant?: string
    steps: number
    attempts: number
    cost: number
    tokens: State["tokens"]
    status: "completed" | "error"
    time: { created: number; completed?: number }
  }

  export type Recorder = (draft: Draft) => Promise<void> | void

  export function empty(model: Provider.Model): State {
    return {
      steps: 0,
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      providerID: model.providerID,
      modelID: model.id,
      finished: false,
    }
  }

  /** Fold one stream event into the accumulator. Pure enough to unit-test. */
  export function accumulate(state: State, event: LLMEvent, model: Provider.Model) {
    if (event.type === "step-finish") {
      const usage = Session.getUsage({
        model,
        usage: event.usage ?? new Usage({}),
        metadata: event.providerMetadata,
      })
      state.steps += 1
      state.cost += usage.cost
      state.tokens.input += usage.tokens.input
      state.tokens.output += usage.tokens.output
      state.tokens.reasoning += usage.tokens.reasoning
      state.tokens.cache.read += usage.tokens.cache.read
      state.tokens.cache.write += usage.tokens.cache.write
      const routed = KiloRoutedModel.readAuto(event.providerMetadata, {
        providerID: model.providerID,
        modelID: model.id,
        selected: model.id,
      })
      if (routed) {
        state.providerID = routed.providerID
        state.modelID = routed.modelID
      }
      return
    }
    if (event.type === "finish") state.finished = true
  }

  /**
   * Wrap a service LLM event stream so its usage lands in the ledger.
   * Streams without a parent attribution (no `service.parentSessionID`) pass
   * through untouched — that is what keeps normal turns and subagent streams
   * out of the ledger.
   */
  export function observe<E>(events: Stream.Stream<LLMEvent, E>, input: Input, record: Recorder = persist) {
    const parent = input.service?.parentSessionID
    if (!parent) return events
    const kind = input.service?.kind ?? "service"
    const state = empty(input.model)
    const variant = input.user?.model?.variant
    const created = Date.now()
    const once = { flushed: false }
    const flush = (status: "completed" | "error") => {
      if (once.flushed) return
      once.flushed = true
      const draft: Draft = {
        id: randomUUID(),
        sessionID: parent,
        kind,
        providerID: state.providerID,
        modelID: state.modelID,
        ...(variant ? { variant } : {}),
        steps: state.steps,
        attempts: Math.max(1, state.steps),
        cost: state.cost,
        tokens: state.tokens,
        status,
        time: { created, completed: Date.now() },
      }
      Promise.resolve()
        .then(() => record(draft))
        .catch((err) => log.error("service usage record failed", { err, kind, sessionID: parent }))
    }
    return events.pipe(
      Stream.tap((event) =>
        Effect.sync(() => {
          accumulate(state, event, input.model)
          if (state.finished) flush("completed")
        }),
      ),
      Stream.tapError(() => Effect.sync(() => flush("error"))),
    )
  }

  /** Insert one ledger row and fold it into the parent session counters. */
  export const write = Effect.fn("KiloServiceUsage.write")(function* (draft: Draft) {
    const { db } = yield* Database.Service
    // Single transaction: the ledger row and the parent session counters must
    // never diverge if a crash lands between the two statements.
    yield* db
      .transaction((tx) =>
        Effect.gen(function* () {
          yield* tx
            .run(
              sql`INSERT INTO kilo_service_usage (
                id, session_id, kind, provider_id, model_id, variant, steps, attempts, cost,
                tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write,
                status, time_created, time_completed
              ) VALUES (
                ${draft.id}, ${draft.sessionID}, ${draft.kind}, ${draft.providerID}, ${draft.modelID},
                ${draft.variant ?? null}, ${draft.steps}, ${draft.attempts}, ${draft.cost},
                ${draft.tokens.input}, ${draft.tokens.output}, ${draft.tokens.reasoning},
                ${draft.tokens.cache.read}, ${draft.tokens.cache.write},
                ${draft.status}, ${draft.time.created}, ${draft.time.completed ?? null}
              )`,
            )
            .pipe(Effect.orDie)
          // Same increment shape as the core session projector's step-finish usage.
          yield* tx
            .update(SessionTable)
            .set({
              cost: sql`${SessionTable.cost} + ${draft.cost}`,
              tokens_input: sql`${SessionTable.tokens_input} + ${draft.tokens.input}`,
              tokens_output: sql`${SessionTable.tokens_output} + ${draft.tokens.output}`,
              tokens_reasoning: sql`${SessionTable.tokens_reasoning} + ${draft.tokens.reasoning}`,
              tokens_cache_read: sql`${SessionTable.tokens_cache_read} + ${draft.tokens.cache.read}`,
              tokens_cache_write: sql`${SessionTable.tokens_cache_write} + ${draft.tokens.cache.write}`,
            })
            .where(eq(SessionTable.id, SessionID.make(draft.sessionID)))
            .run()
            .pipe(Effect.orDie)
        }),
      )
      .pipe(Effect.orDie)
  })

  export function persist(draft: Draft): Promise<void> {
    // Dynamic import: a top-level AppRuntime edge would pull the whole app
    // layer graph into `session/llm.ts` module initialization and create an
    // import cycle (llm -> service-usage -> app-runtime -> … -> compaction).
    return import("@/effect/app-runtime")
      .then(({ AppRuntime }) => AppRuntime.runPromise(write(draft)))
      .catch((err) => {
        log.error("failed to persist service usage", { err, kind: draft.kind, sessionID: draft.sessionID })
      })
  }

  /**
   * Record a non-streaming completion (e.g. `generateText` in enhance-prompt)
   * from AI SDK usage counts. No-ops without a parent session.
   */
  export function fromText(input: {
    kind: Kind
    sessionID?: string
    model: Provider.Model
    variant?: string
    usage: {
      inputTokens?: number
      outputTokens?: number
      totalTokens?: number
      reasoningTokens?: number
      cachedInputTokens?: number
    }
    status?: "completed" | "error"
    created?: number
  }): Promise<void> {
    if (!input.sessionID) return Promise.resolve()
    const usage = Session.getUsage({
      model: input.model,
      usage: new Usage({
        inputTokens: input.usage.inputTokens ?? 0,
        outputTokens: input.usage.outputTokens ?? 0,
        totalTokens: input.usage.totalTokens ?? (input.usage.inputTokens ?? 0) + (input.usage.outputTokens ?? 0),
        reasoningTokens: input.usage.reasoningTokens,
        cacheReadInputTokens: input.usage.cachedInputTokens,
      }),
    })
    const created = input.created ?? Date.now()
    return persist({
      id: randomUUID(),
      sessionID: input.sessionID,
      kind: input.kind,
      providerID: input.model.providerID,
      modelID: input.model.id,
      ...(input.variant ? { variant: input.variant } : {}),
      steps: 1,
      attempts: 1,
      cost: usage.cost,
      tokens: {
        input: usage.tokens.input,
        output: usage.tokens.output,
        reasoning: usage.tokens.reasoning,
        cache: { read: usage.tokens.cache.read, write: usage.tokens.cache.write },
      },
      status: input.status ?? "completed",
      time: { created, completed: Date.now() },
    })
  }

  type Row = {
    id: string
    session_id: string
    kind: string
    provider_id: string
    model_id: string
    variant: string | null
    steps: number
    attempts: number
    cost: number
    tokens_input: number
    tokens_output: number
    tokens_reasoning: number
    tokens_cache_read: number
    tokens_cache_write: number
    status: string
    time_created: number
    time_completed: number | null
  }

  export function entry(row: Row): Entry {
    return {
      id: row.id,
      sessionID: SessionID.make(row.session_id),
      kind: row.kind,
      providerID: ProviderV2.ID.make(row.provider_id),
      modelID: ModelV2.ID.make(row.model_id),
      ...(row.variant ? { variant: row.variant } : {}),
      steps: row.steps,
      attempts: row.attempts,
      cost: row.cost,
      tokens: {
        input: row.tokens_input,
        output: row.tokens_output,
        reasoning: row.tokens_reasoning,
        cache: { read: row.tokens_cache_read, write: row.tokens_cache_write },
      },
      status: row.status === "error" ? "error" : "completed",
      time: {
        created: row.time_created,
        ...(row.time_completed == null ? {} : { completed: row.time_completed }),
      },
    }
  }

  export function summarize(entries: Entry[]): Info {
    const totals = {
      calls: entries.length,
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    }
    for (const item of entries) {
      totals.cost += item.cost
      totals.tokens.input += item.tokens.input
      totals.tokens.output += item.tokens.output
      totals.tokens.reasoning += item.tokens.reasoning
      totals.tokens.cache.read += item.tokens.cache.read
      totals.tokens.cache.write += item.tokens.cache.write
    }
    return { entries, totals }
  }

  export const list = Effect.fn("KiloServiceUsage.list")(function* (sessionID: SessionID) {
    const { db } = yield* Database.Service
    const rows = yield* db
      .all<Row>(
        sql`SELECT * FROM kilo_service_usage WHERE session_id = ${sessionID} ORDER BY time_created ASC, id ASC`,
      )
      .pipe(Effect.orDie)
    return summarize(rows.map(entry))
  })

  /** Per-model rollup shaped like the `ModelUsage` SQL rows, for merging. */
  export type ModelRow = {
    providerID: ProviderV2.ID
    modelID: ModelV2.ID
    steps: number
    cost: number
    scoped: number
    input: number
    output: number
    reasoning: number
    read: number
    write: number
  }

  export const modelRows = Effect.fn("KiloServiceUsage.modelRows")(function* (input: {
    sessions: SessionID[]
    subtree: SessionID[]
  }) {
    if (input.sessions.length === 0) return []
    const { db } = yield* Database.Service
    const scoped = new Set<string>(input.subtree)
    const rows = yield* db
      .all<Row>(
        sql`SELECT * FROM kilo_service_usage WHERE session_id IN (${sql.join(
          input.sessions.map((id) => sql`${id}`),
          sql`,`,
        )})`,
      )
      .pipe(Effect.orDie)
    return rows.map(
      (row): ModelRow => ({
        providerID: ProviderV2.ID.make(row.provider_id),
        modelID: ModelV2.ID.make(row.model_id),
        steps: row.steps,
        cost: row.cost,
        scoped: scoped.has(row.session_id) ? row.cost : 0,
        input: row.tokens_input,
        output: row.tokens_output,
        reasoning: row.tokens_reasoning,
        read: row.tokens_cache_read,
        write: row.tokens_cache_write,
      }),
    )
  })
}
