import type { KiloClient, Message } from "@kilocode/sdk/v2/client"
import { setTimeout as delay } from "node:timers/promises"
import type { ChildExecutionMessage } from "../../webview-ui/src/types/messages"
import { nextCursor } from "./message-page"

const LIMIT = 8

interface Watch {
  refs: number
  directory: string
  last?: ChildExecutionMessage
  read?: AbortController
  seeded?: boolean
}

function retryable(status = 0) {
  return status < 400 || status >= 500 || status === 408 || status === 429
}

/** Card headers subscribe independently of child transcript visibility. */
export class ChildExecutions {
  private readonly watches = new Map<string, Watch>()

  constructor(private readonly post: (value: ChildExecutionMessage) => void) {}

  has(id: string) {
    return this.watches.has(id)
  }

  watch(client: KiloClient | null, sessionID: string, directory: string) {
    const watch: Watch = this.watches.get(sessionID) ?? { refs: 0, directory }
    this.watches.set(sessionID, watch)
    watch.refs++
    if (watch.last) this.post(watch.last)
    if (client && !watch.read && !watch.seeded) return this.seed(client, sessionID, watch)
  }

  // Even a previously seeded, now idle child may have finished on another
  // model during the disconnect, with no future SSE event to correct it.
  reconnect(client: KiloClient | null) {
    for (const [id, watch] of this.watches) {
      watch.read?.abort()
      watch.seeded = false
      if (client) void this.seed(client, id, watch)
    }
  }

  private async seed(client: KiloClient, sessionID: string, watch: Watch) {
    const read = new AbortController()
    watch.read = read
    const { signal } = read
    const start = watch.last
    const seen = new Set<string>()
    let before: string | undefined
    let wait = 500
    try {
      while (!signal.aborted) {
        const page = await client.session
          .messages({ sessionID, directory: watch.directory, limit: LIMIT, before }, { signal })
          .catch(() => undefined)
        if (signal.aborted) return
        if (!page?.data) {
          if (!retryable(page?.response?.status)) return
          // Keep the subscription, and retry this page without waiting for a
          // new subscriber or an assistant event (completed children have none).
          await delay(wait, undefined, { signal })
          wait = Math.min(wait * 2, 30_000)
          continue
        }
        wait = 500
        const last = page.data.findLast(({ info }) => info.role === "assistant")
        if (last) this.update(last.info, watch.last !== start)
        const cursor = nextCursor(page.data, LIMIT, page.response?.headers)
        if (last || !page.data.length || !cursor || seen.has(cursor)) {
          watch.seeded = true
          return
        }
        seen.add(cursor)
        before = cursor
      }
    } catch (err) {
      if (!signal.aborted) console.warn("[Kilo New] Child execution lookup failed:", err)
    } finally {
      if (watch.read === read) watch.read = undefined
    }
  }

  update(info: Message, stale = false) {
    if (info.role !== "assistant") return
    const watch = this.watches.get(info.sessionID)
    if (!watch) return
    const last = watch.last
    if (last && (info.time.created < last.created || (info.time.created === last.created && info.id < last.messageID)))
      return
    if (
      last?.messageID === info.id &&
      (stale ||
        (last.agent === info.agent &&
          last.model.providerID === info.providerID &&
          last.model.modelID === info.modelID &&
          last.model.variant === info.variant))
    )
      return
    watch.last = {
      type: "childExecution",
      sessionID: info.sessionID,
      messageID: info.id,
      created: info.time.created,
      agent: info.agent,
      model: { providerID: info.providerID, modelID: info.modelID, variant: info.variant },
    }
    this.post(watch.last)
  }

  release(id: string) {
    const watch = this.watches.get(id)
    if (watch && --watch.refs === 0) this.delete(id)
  }

  delete(id: string) {
    this.watches.get(id)?.read?.abort()
    this.watches.delete(id)
  }

  clear() {
    for (const id of this.watches.keys()) this.delete(id)
  }
}
