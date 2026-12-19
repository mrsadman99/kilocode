import { describe, expect, it } from "bun:test"
import {
  attachServices,
  buildRuns,
  serviceStage,
  visibleStages,
  type MessageItem,
  type Run,
  type ServiceRecord,
} from "../../src/prompt-timeline/runs"
import type { Part, UserMessage } from "@kilocode/sdk/v2/client"

const sid = "ses_test"

function user(id: string, created: number, text: string): MessageItem {
  const info: UserMessage = {
    id,
    sessionID: sid,
    role: "user",
    time: { created },
    agent: "build",
    model: { providerID: "anthropic", modelID: "claude" },
  }
  const parts: Part[] = [{ id: `${id}-text`, sessionID: sid, messageID: id, type: "text", text }]
  return { info, parts }
}

function record(overrides?: Partial<ServiceRecord>): ServiceRecord {
  return {
    id: "rec_1",
    kind: "title",
    providerID: "kilo",
    modelID: "kilo-small",
    variant: "low",
    steps: 1,
    attempts: 1,
    cost: 0.002,
    tokens: { input: 100, output: 10, reasoning: 2, cache: { read: 30, write: 5 } },
    status: "completed",
    time: { created: 1_500, completed: 2_000 },
    ...overrides,
  }
}

function runs(times: number[]): Run[] {
  return buildRuns(times.map((time, index) => user(`msg_${index}`, time, `prompt ${index}`)))
}

describe("serviceStage", () => {
  it("builds a completed service stage with model, tokens, and cost", () => {
    const stage = serviceStage(record())
    expect(stage.kind).toBe("service")
    expect(stage.id).toBe("service-rec_1")
    expect(stage.icon).toBe("wand-sparkles")
    expect(stage.title).toBe("title")
    expect(stage.subtitle).toBe("kilo/kilo-small")
    expect(stage.status).toBe("completed")
    expect(stage.duration).toBe(500)
    // raw recorded counters, matching stepStage semantics (cache/reasoning not folded)
    expect(stage.tokens).toEqual({ input: 100, output: 10 })
    expect(stage.cost).toBe(0.002)
    expect(stage.model).toEqual({ providerID: "kilo", modelID: "kilo-small", variant: "low" })
  })

  it("maps error records and omits variant and duration when absent", () => {
    const stage = serviceStage(record({ status: "error", variant: undefined, time: { created: 1_500 } }))
    expect(stage.status).toBe("error")
    expect(stage.model).toEqual({ providerID: "kilo", modelID: "kilo-small" })
    expect(stage.duration).toBeUndefined()
  })
})

describe("attachServices", () => {
  it("attaches each record to the last run started at or before it", () => {
    const items = runs([1_000, 3_000])
    attachServices(items, [
      record({ id: "a", time: { created: 1_500 } }),
      record({ id: "b", time: { created: 3_500 } }),
    ])
    expect(items[0]!.stages.map((stage) => stage.id)).toEqual(["service-a"])
    expect(items[1]!.stages.map((stage) => stage.id)).toEqual(["service-b"])
  })

  it("falls back to the first run for records before any prompt", () => {
    const items = runs([1_000])
    attachServices(items, [record({ time: { created: 100 } })])
    expect(items[0]!.stages.length).toBe(1)
  })

  it("is a no-op without runs or records", () => {
    expect(attachServices([], [record()])).toEqual([])
    const items = runs([1_000])
    attachServices(items, [])
    expect(items[0]!.stages).toEqual([])
  })
})

describe("visibleStages", () => {
  it("hides service stages by default and reveals them on toggle", () => {
    const items = runs([1_000])
    attachServices(items, [record()])
    items[0]!.stages.unshift({
      id: "step",
      kind: "step",
      icon: "layers",
      title: "Model step",
      status: "completed",
    })
    expect(visibleStages(items[0]!, false).map((stage) => stage.kind)).toEqual(["step"])
    expect(visibleStages(items[0]!, true).map((stage) => stage.kind)).toEqual(["step", "service"])
  })
})
