import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import * as Stream from "effect/Stream"
import { Usage, type LLMEvent } from "@opencode-ai/llm"
import { KiloServiceUsage } from "@/kilocode/session/service-usage"
import { ModelUsage } from "@/kilocode/session/model-usage"
import type { Provider } from "@/provider/provider"

function model(overrides?: Partial<Provider.Model>): Provider.Model {
  return {
    id: "small-model",
    providerID: "test",
    name: "Small Model",
    limit: { context: 100_000, input: 0, output: 32_000 },
    cost: { input: 3, output: 15, cache: { read: 0.3, write: 3.75 } },
    capabilities: {
      toolcall: true,
      attachment: false,
      reasoning: false,
      temperature: true,
      input: { text: true, image: false, audio: false, video: false },
      output: { text: true, image: false, audio: false, video: false },
    },
    api: { npm: "@ai-sdk/anthropic" },
    options: {},
    ...overrides,
  } as Provider.Model
}

const stepFinish = (usage: Usage): LLMEvent =>
  ({ type: "step-finish", index: 0, reason: "stop", usage }) as unknown as LLMEvent

const finish = (): LLMEvent => ({ type: "finish", reason: "stop" }) as unknown as LLMEvent

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function input(overrides?: Partial<KiloServiceUsage.Input>): KiloServiceUsage.Input {
  return {
    sessionID: "title-ses_1",
    model: model(),
    user: { model: { variant: "low" } },
    service: { kind: "title", parentSessionID: "ses_1" },
    ...overrides,
  }
}

describe("KiloServiceUsage.accumulate", () => {
  test("folds step-finish usage through the real cost computation", () => {
    const state = KiloServiceUsage.empty(model())
    KiloServiceUsage.accumulate(
      state,
      stepFinish(
        new Usage({
          inputTokens: 1_000,
          outputTokens: 100,
          totalTokens: 1_100,
          reasoningTokens: 20,
          cacheReadInputTokens: 300,
          cacheWriteInputTokens: 50,
        }),
      ),
      model(),
    )
    KiloServiceUsage.accumulate(state, finish(), model())

    expect(state.steps).toBe(1)
    expect(state.finished).toBe(true)
    // getUsage subtracts cache tokens from input and reasoning tokens from output
    expect(state.tokens.input).toBe(1_000 - 300 - 50)
    expect(state.tokens.output).toBe(80)
    expect(state.tokens.reasoning).toBe(20)
    expect(state.tokens.cache.read).toBe(300)
    expect(state.tokens.cache.write).toBe(50)
    // 650*3/1M + 80*15/1M + 300*0.3/1M + 50*3.75/1M + 20*15/1M
    expect(state.cost).toBeCloseTo((650 * 3 + 80 * 15 + 300 * 0.3 + 50 * 3.75 + 20 * 15) / 1_000_000, 12)
  })

  test("ignores events that carry no usage", () => {
    const state = KiloServiceUsage.empty(model())
    KiloServiceUsage.accumulate(state, { type: "text-delta", id: "t1", text: "hi" } as unknown as LLMEvent, model())
    expect(state.steps).toBe(0)
    expect(state.cost).toBe(0)
  })
})

describe("KiloServiceUsage.observe", () => {
  test("passes untagged streams through without recording", async () => {
    const events = Stream.fromIterable([stepFinish(new Usage({})), finish()])
    const drafts: KiloServiceUsage.Draft[] = []
    const observed = KiloServiceUsage.observe(events, input({ service: undefined }), (draft) => {
      drafts.push(draft)
    })
    expect(observed).toBe(events)
    await Effect.runPromise(Stream.runDrain(observed))
    await tick()
    expect(drafts).toEqual([])
  })

  test("skips attribution without a parent session", async () => {
    const events = Stream.fromIterable([stepFinish(new Usage({})), finish()])
    const drafts: KiloServiceUsage.Draft[] = []
    const observed = KiloServiceUsage.observe(events, input({ service: { kind: "project-copy" } }), (draft) => {
      drafts.push(draft)
    })
    expect(observed).toBe(events)
    await Effect.runPromise(Stream.runDrain(observed))
    await tick()
    expect(drafts).toEqual([])
  })

  test("records one attributed draft on stream completion", async () => {
    const events = Stream.fromIterable([
      stepFinish(new Usage({ inputTokens: 100, outputTokens: 10, totalTokens: 110 })),
      finish(),
    ])
    const drafts: KiloServiceUsage.Draft[] = []
    const observed = KiloServiceUsage.observe(events, input(), (draft) => {
      drafts.push(draft)
    })
    await Effect.runPromise(Stream.runDrain(observed))
    await tick()

    expect(drafts.length).toBe(1)
    const draft = drafts[0]!
    expect(draft.kind).toBe("title")
    expect(draft.sessionID).toBe("ses_1")
    expect(draft.providerID).toBe("test")
    expect(draft.modelID).toBe("small-model")
    expect(draft.variant).toBe("low")
    expect(draft.steps).toBe(1)
    expect(draft.attempts).toBe(1)
    expect(draft.status).toBe("completed")
    expect(draft.tokens.input).toBe(100)
    expect(draft.tokens.output).toBe(10)
    expect(draft.time.completed).toBeGreaterThanOrEqual(draft.time.created)
  })

  test("records an error draft exactly once on stream failure", async () => {
    const events = Stream.fromIterable([stepFinish(new Usage({ inputTokens: 5 }))]).pipe(
      Stream.concat(Stream.fail(new Error("boom"))),
    )
    const drafts: KiloServiceUsage.Draft[] = []
    const observed = KiloServiceUsage.observe(events, input(), (draft) => {
      drafts.push(draft)
    })
    const exit = await Effect.runPromiseExit(Stream.runDrain(observed))
    expect(exit._tag).toBe("Failure")
    await tick()

    expect(drafts.length).toBe(1)
    expect(drafts[0]!.status).toBe("error")
    expect(drafts[0]!.steps).toBe(1)
    expect(drafts[0]!.tokens.input).toBe(5)
  })
})

describe("KiloServiceUsage.summarize", () => {
  const row = {
    id: "r1",
    session_id: "ses_1",
    kind: "branch-name",
    provider_id: "test",
    model_id: "small-model",
    variant: null,
    steps: 1,
    attempts: 1,
    cost: 0.5,
    tokens_input: 10,
    tokens_output: 2,
    tokens_reasoning: 1,
    tokens_cache_read: 3,
    tokens_cache_write: 4,
    status: "completed",
    time_created: 100,
    time_completed: 120,
  }

  test("maps rows to entries and totals", () => {
    const entries = [row, { ...row, id: "r2", cost: 0.25, status: "error" }].map((item) =>
      KiloServiceUsage.entry(item as never),
    )
    expect(entries[0]!.sessionID as string).toBe("ses_1")
    expect(entries[0]!.providerID as string).toBe("test")
    expect(entries[0]!.variant).toBeUndefined()
    expect(entries[0]!.time).toEqual({ created: 100, completed: 120 })
    expect(entries[1]!.status).toBe("error")

    const info = KiloServiceUsage.summarize(entries)
    expect(info.totals.calls).toBe(2)
    expect(info.totals.cost).toBeCloseTo(0.75, 12)
    expect(info.totals.tokens).toEqual({ input: 20, output: 4, reasoning: 2, cache: { read: 6, write: 8 } })
  })
})

describe("ModelUsage.merge", () => {
  const base = (overrides?: {
    providerID?: string
    modelID?: string
    steps?: number
    cost?: number
    scoped?: number
  }): ModelUsage.Row =>
    ({
      providerID: "test",
      modelID: "big-model",
      steps: 3,
      cost: 1,
      scoped: 1,
      input: 10,
      output: 5,
      reasoning: 0,
      read: 0,
      write: 0,
      ...overrides,
    }) as unknown as ModelUsage.Row

  test("folds service rows into matching model rows", () => {
    const merged = ModelUsage.merge([base()], [base({ modelID: "big-model", steps: 1, cost: 0.5, scoped: 0.5 })])
    expect(merged.length).toBe(1)
    expect(merged[0]!.steps).toBe(4)
    expect(merged[0]!.cost).toBe(1.5)
    expect(merged[0]!.scoped).toBe(1.5)
  })

  test("appends unseen models and keeps cost-descending order", () => {
    const merged = ModelUsage.merge([base({ cost: 0.1 })], [
      base({ providerID: "other", modelID: "cheap", cost: 0.01 }),
      base({ modelID: "small", cost: 2 }),
    ])
    expect(merged.map((row) => `${row.providerID}/${row.modelID}`)).toEqual([
      "test/small",
      "test/big-model",
      "other/cheap",
    ])
  })

  test("does not mutate the extra rows", () => {
    const extra = base({ modelID: "small", cost: 2 })
    ModelUsage.merge([base()], [extra])
    expect(extra.steps).toBe(3)
    expect(extra.cost).toBe(2)
  })
})
