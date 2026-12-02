import { describe, expect, it } from "bun:test"
import { createKiloClient } from "@kilocode/sdk/v2/client"
import { ChildExecutions } from "../../src/kilo-provider/child-executions"

const queued = Array.from({ length: 8 }, (_, i) => ({
  info: { role: "user", id: `u${i}`, time: { created: 10 + i }, agent: "queued" },
  parts: [],
}))
const assistant = (agent: string) => ({
  info: {
    role: "assistant",
    sessionID: "child",
    id: "a",
    time: { created: 1, completed: 2 },
    agent,
    providerID: "kilo",
    modelID: "m",
  },
  parts: [],
})
const page = (items: unknown[], cursor?: string) =>
  Response.json(items, { headers: cursor ? { "X-Next-Cursor": cursor } : {} })

function client(read: (before: string | null) => Response | Promise<Response>) {
  return createKiloClient({
    baseUrl: "http://localhost",
    fetch: (async (request: Request) => read(new URL(request.url).searchParams.get("before"))) as typeof fetch,
  })
}

describe("child execution history", () => {
  it("recovers an older assistant when a proxy strips the cursor from a full page", async () => {
    const calls: (string | null)[] = []
    const api = client((before) => {
      calls.push(before)
      return before ? page([assistant("completed")]) : page(queued)
    })
    const sent: string[] = []
    await new ChildExecutions((msg) => sent.push(msg.agent)).watch(api, "child", "/repo")
    expect(calls).toHaveLength(2)
    expect(calls[0]).toBeNull()
    expect(JSON.parse(Buffer.from(calls[1]!, "base64url").toString())).toEqual({ id: "u0", time: 10 })
    expect(sent).toEqual(["completed"])
  })

  it("retries a failed older page and finds a completed assistant behind queued prompts", async () => {
    const calls: (string | null)[] = []
    const api = client((before) => {
      calls.push(before)
      if (!before) return page(queued, "first")
      if (before === "first") return page(queued, "second")
      if (calls.length === 3) return Response.json({}, { status: 503 })
      return page([assistant("completed"), ...queued.slice(1)], "unused")
    })
    const sent: string[] = []
    const watches = new ChildExecutions((msg) => sent.push(msg.agent))
    const load = watches.watch(api, "child", "/repo")
    watches.watch(api, "child", "/repo")
    watches.release("child")
    await load
    expect(calls).toEqual([null, "first", "second", "second"])
    expect(sent).toEqual(["completed"])
    watches.release("child")
    expect(watches.has("child")).toBe(false)
  })

  it.each(["end", "cycle"])("stops without using queued intent at history %s", async (mode) => {
    const calls: (string | null)[] = []
    const api = client((before) => {
      calls.push(before)
      if (!before) return page(queued, "first")
      if (before === "first") return page(queued, "second")
      return mode === "cycle" && calls.length === 3 ? page(queued, "first") : page(queued.slice(0, 1))
    })
    const sent: unknown[] = []
    const watches = new ChildExecutions((msg) => sent.push(msg))
    await watches.watch(api, "child", "/repo")
    expect(calls).toEqual([null, "first", "second"])
    expect(sent).toEqual([])
  })

  it("keeps offline subscribers and reseeds completed children on reconnect without accepting an obsolete page", async () => {
    const sent: string[] = []
    const finished = Promise.withResolvers<void>()
    const watches = new ChildExecutions((msg) => {
      sent.push(msg.agent)
      if (msg.agent === "after") finished.resolve()
    })
    watches.watch(null, "child", "/repo")
    await watches.watch(
      client(() => page([assistant("before")])),
      "child",
      "/repo",
    )
    watches.release("child")
    const started = Promise.withResolvers<void>()
    const pending = Promise.withResolvers<Response>()
    watches.reconnect(
      client((before) => {
        if (!before) return page(queued, "older")
        started.resolve()
        return pending.promise
      }),
    )
    await started.promise
    watches.reconnect(null)
    watches.reconnect(client(() => page([assistant("after")])))
    await finished.promise
    pending.resolve(page([assistant("obsolete")]))
    await Bun.sleep(0)
    expect(sent).toEqual(["before", "after"])
    watches.release("child")
    expect(watches.has("child")).toBe(false)
  })
})
