import { describe, expect, it, mock } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import type { Session } from "@kilocode/sdk/v2/client"
import { handleForkSession, type ForkContext } from "../../src/kilo-provider/fork-session"

const session = { id: "fork", title: "fork", createdAt: "", updatedAt: "" } as Session

function ctx(overrides: Partial<ForkContext> = {}): ForkContext {
  const client = {
    session: {
      fork: mock(async () => ({ data: session })),
      promptAsync: mock(async () => ({})),
    },
  }
  return {
    connection: { getClient: () => client } as never,
    post: () => undefined,
    register: () => undefined,
    forked: () => undefined,
    directory: () => "/repo",
    ...overrides,
  }
}

describe("sidebar fork session", () => {
  it("registers the fork before reporting its source tab", async () => {
    const order: string[] = []
    const forked = mock((_session: Session, sourceID: string) => order.push(`forked:${sourceID}`))
    const register = mock(() => order.push("registered"))

    await handleForkSession(ctx({ forked, register }), "source", "message")

    expect(order).toEqual(["registered", "forked:source"])
    expect(forked).toHaveBeenCalledWith(session, "source")
  })

  it("forks a running source immediately at the requested fork point", async () => {
    const fork = mock(async () => ({ data: session }))
    const post = mock(() => undefined)
    const client = { session: { fork, promptAsync: mock(async () => ({})) } }

    await handleForkSession(ctx({ connection: { getClient: () => client } as never, post }), "source", "message")

    expect(fork).toHaveBeenCalledWith(
      { sessionID: "source", directory: "/repo", messageID: "message" },
      { throwOnError: true },
    )
    expect(post).not.toHaveBeenCalled()
  })
})

describe("sidebar fork button visibility", () => {
  it("keeps the message fork handler available while a turn runs", () => {
    const app = fs.readFileSync(path.resolve(import.meta.dir, "../../webview-ui/src/App.tsx"), "utf-8")
    // The host and CLI fork running sources; an idle-only webview gate hides the
    // button mid-turn even though the fork path below it is status-independent.
    expect(app).not.toContain("handleForkMessage : undefined")
    expect(app.match(/onForkMessage=\{handleForkMessage\}/g)).toHaveLength(2)
  })
})
