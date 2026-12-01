import { describe, expect, test } from "bun:test"
import { streamText, tool, wrapLanguageModel } from "ai"
import { MockLanguageModelV3 } from "ai/test"
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider"
import z from "zod"
import { Effect, Stream } from "effect"
import { LLMEvent } from "@opencode-ai/llm"
import { KiloLLM } from "@/kilocode/session/llm"

describe("kilocode.session.llm.timeout", () => {
  test("uses prepared options before the provider fallback", () => {
    const result = KiloLLM.timeout({
      options: { chunkTimeout: 15_000 },
      fallback: { chunkTimeout: 30_000 },
    })

    expect(result).toBe(15_000)
  })

  test("uses the provider fallback when prepared options omit the timeout", () => {
    const result = KiloLLM.timeout({
      options: {},
      fallback: { chunkTimeout: 30_000 },
    })

    expect(result).toBe(30_000)
  })

  test("uses the provider fallback when the prepared value is not a number", () => {
    const result = KiloLLM.timeout({
      options: { chunkTimeout: "15_000" },
      fallback: { chunkTimeout: 30_000 },
    })

    expect(result).toBe(30_000)
  })

  test("applies the conservative backstop when nothing is configured", () => {
    expect(KiloLLM.timeout({ options: {} })).toBe(300_000)
    expect(KiloLLM.timeout({ options: {}, fallback: {} })).toBe(300_000)
  })

  test("a non-positive chunkTimeout disables the guard", () => {
    expect(KiloLLM.timeout({ options: { chunkTimeout: 0 } })).toBeUndefined()
    expect(KiloLLM.timeout({ options: { chunkTimeout: -1 } })).toBeUndefined()
    expect(KiloLLM.timeout({ options: {}, fallback: { chunkTimeout: 0 } })).toBeUndefined()
  })
})

describe("provider idle timeout", () => {
  function model(source: UnderlyingDefaultSource<LanguageModelV3StreamPart>) {
    return wrapLanguageModel({
      model: new MockLanguageModelV3({ doStream: { stream: new ReadableStream(source) } }),
      middleware: KiloLLM.idle(30),
    })
  }

  function task() {
    return model({
      start(ctrl) {
        ctrl.enqueue({ type: "tool-call", toolCallId: "1", toolName: "task", input: "{}" })
        ctrl.enqueue({
          type: "finish",
          finishReason: { unified: "tool-calls", raw: "tool_calls" },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
        })
        ctrl.close()
      },
    })
  }

  test("waits for a local tool even after the chunk deadline", async () => {
    const result = streamText({
      model: task(),
      prompt: "run task",
      tools: {
        task: tool({
          inputSchema: z.object({}),
          async execute(_, { abortSignal }) {
            await Bun.sleep(90)
            abortSignal?.throwIfAborted()
            return "done"
          },
        }),
      },
    })
    expect((await result.toolResults).map((part) => part.output)).toEqual(["done"])
    expect(await result.finishReason).toBe("tool-calls")
  })

  test("times out a silent provider after partial output and cancels its reader", async () => {
    const cancelled = Promise.withResolvers<unknown>()
    const result = streamText({
      model: model({
        start(ctrl) {
          ctrl.enqueue({ type: "text-start", id: "text" })
          ctrl.enqueue({ type: "text-delta", id: "text", delta: "partial" })
        },
        cancel: cancelled.resolve,
      }),
      prompt: "hello",
      onError() {},
    })
    await expect(Array.fromAsync(result.fullStream)).rejects.toMatchObject({ name: "ProviderResponseStreamError" })
    const error = await cancelled.promise
    expect(error).toMatchObject({ name: "ProviderResponseStreamError" })
  })

  test("does not shorten the provider's first-chunk deadline", async () => {
    const result = streamText({
      model: model({
        async pull(ctrl) {
          await Bun.sleep(90)
          ctrl.enqueue({ type: "text-start", id: "text" })
          ctrl.enqueue({ type: "text-delta", id: "text", delta: "hello" })
          ctrl.enqueue({ type: "text-end", id: "text" })
          ctrl.close()
        },
      }),
      prompt: "hello",
    })
    expect(await result.text).toBe("hello")
  })

  test("explicit stop still reaches a running tool", async () => {
    const ctrl = new AbortController()
    const started = Promise.withResolvers<void>()
    const stopped = Promise.withResolvers<unknown>()
    const result = streamText({
      model: task(),
      prompt: "run task",
      abortSignal: ctrl.signal,
      tools: {
        task: tool({
          inputSchema: z.object({}),
          async execute(_, { abortSignal }) {
            abortSignal!.addEventListener("abort", () => stopped.resolve(abortSignal!.reason), { once: true })
            started.resolve()
            await stopped.promise
            return "stopped"
          },
        }),
      },
    })
    const events = Array.fromAsync(result.fullStream)
    await started.promise
    ctrl.abort()
    expect(await stopped.promise).toBe(ctrl.signal.reason)
    expect((await events).some((part) => part.type === "abort")).toBe(true)
  })
})

describe("kilocode.session.llm.text", () => {
  test("joins text delta events", async () => {
    const out = await Effect.runPromise(
      KiloLLM.text(
        Stream.make(
          LLMEvent.textDelta({ id: "text", text: "hello " }),
          LLMEvent.textDelta({ id: "text", text: "world" }),
        ),
      ),
    )

    expect(out).toBe("hello world")
  })

  test("fails on stream errors after partial text", async () => {
    const err = new Error("provider unavailable")
    const text = KiloLLM.text(
      Stream.concat(Stream.make(LLMEvent.textDelta({ id: "text", text: "partial" })), Stream.fail(err)),
    )

    await expect(Effect.runPromise(text)).rejects.toThrow("provider unavailable")
  })

  test("fails on stream interruption", async () => {
    const text = KiloLLM.text(Stream.fail(new DOMException("Aborted", "AbortError")))

    await expect(Effect.runPromise(text)).rejects.toMatchObject({ name: "AbortError" })
  })
})
