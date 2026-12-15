import { describe, expect, test } from "bun:test"
import { Effect, Logger, Stream } from "effect"
import { LLMEvent, Usage } from "@opencode-ai/llm"
import { KiloLLMUsage } from "@/kilocode/session/llm-usage"
import type { Provider } from "@/provider/provider"

const model = {
  id: "test-model",
  providerID: "test",
  name: "Test",
  limit: { context: 100_000, output: 32_000 },
  cost: { input: 3, output: 15, cache: { read: 0.3, write: 3.75 } },
  options: {},
} as Provider.Model

const provider = { id: "test" } as Provider.Info

const usage = new Usage({
  inputTokens: 1_000,
  outputTokens: 50,
  reasoningTokens: 10,
  cacheReadInputTokens: 200,
  cacheWriteInputTokens: 300,
  totalTokens: 1_550,
})

// inputTokens are cache-inclusive: adjusted input = 1000 - 200 - 300 = 500
// cost = 500*3/1e6 + 40*15/1e6 + 10*15/1e6 (reasoning at output rate) + 200*0.3/1e6 + 300*3.75/1e6
const cost = 500 * 3e-6 + 40 * 15e-6 + 10 * 15e-6 + 200 * 0.3e-6 + 300 * 3.75e-6

function setup() {
  const captured: unknown[] = []
  const logger = Logger.make((options) => {
    captured.push(options.message)
  })
  const layer = Logger.layer([logger], { mergeWithExisting: false })
  const observe = (events: Stream.Stream<LLMEvent, unknown>, small?: boolean) =>
    KiloLLMUsage.observe({
      events,
      sessionID: "ses_test",
      model,
      provider,
      agent: { name: "build", mode: "primary" },
      small,
    }).pipe(Stream.runCollect, Effect.provide(layer))
  const records = () =>
    captured.flatMap((entry) =>
      Array.isArray(entry) ? entry.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null) : [],
    )
  return { observe, records }
}

describe("kilocode.session.llm-usage.observe", () => {
  test("passes events through unchanged", async () => {
    const { observe } = setup()
    const events = [
      LLMEvent.stepStart({ index: 0 }),
      LLMEvent.textDelta({ id: "text", text: "hello" }),
      LLMEvent.stepFinish({ index: 0, reason: "stop", usage }),
      LLMEvent.finish({ reason: "stop", usage }),
    ]
    const out = await Effect.runPromise(observe(Stream.make(...events)))
    expect(Array.from(out)).toEqual(events)
  })

  test("logs tokens and cost on step-finish", async () => {
    const { observe, records } = setup()
    await Effect.runPromise(
      observe(Stream.make(LLMEvent.stepFinish({ index: 0, reason: "stop", usage })), true),
    )
    const entry = records().find((x) => x["tokens.total"] !== undefined)
    expect(entry).toBeDefined()
    expect(entry).toMatchObject({
      providerID: "test",
      modelID: "test-model",
      "session.id": "ses_test",
      small: "true",
      agent: "build",
      mode: "primary",
      "tokens.input": 500,
      "tokens.output": 40,
      "tokens.reasoning": 10,
      "tokens.cache.read": 200,
      "tokens.cache.write": 300,
      "tokens.total": 1_550,
    })
    expect(entry!["cost"] as number).toBeCloseTo(cost, 12)
  })

  test("logs one line per provider request in a tool loop", async () => {
    const { observe, records } = setup()
    await Effect.runPromise(
      observe(
        Stream.make(
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls", usage }),
          LLMEvent.stepFinish({ index: 1, reason: "stop", usage }),
        ),
      ),
    )
    const entries = records().filter((x) => x["tokens.total"] !== undefined)
    expect(entries).toHaveLength(2)
    expect(entries.map((x) => x["step.index"])).toEqual([0, 1])
    expect(entries.every((x) => x["small"] === "false")).toBe(true)
  })

  test("skips logging when usage is missing and keeps the event", async () => {
    const { observe, records } = setup()
    const out = await Effect.runPromise(observe(Stream.make(LLMEvent.stepFinish({ index: 0, reason: "stop" }))))
    expect(Array.from(out)).toHaveLength(1)
    expect(records().filter((x) => x["tokens.total"] !== undefined)).toHaveLength(0)
  })

  test("propagates stream failures", async () => {
    const { observe } = setup()
    const err = new Error("provider down")
    await expect(
      Effect.runPromise(
        observe(Stream.concat(Stream.make(LLMEvent.stepFinish({ index: 0, reason: "stop", usage })), Stream.fail(err))),
      ),
    ).rejects.toThrow("provider down")
  })
})
