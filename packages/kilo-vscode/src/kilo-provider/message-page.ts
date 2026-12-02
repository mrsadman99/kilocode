import type { KiloClient } from "@kilocode/sdk/v2/client"
import { retry } from "../services/cli-backend/retry"

export const MESSAGE_PAGE_LIMIT = 80

// Bound assistant-boundary backfill so corrupt histories cannot load an entire session.
const FILL_LIMIT = 2

type Item = { info: { id: string; time: { created: number } } }

/**
 * Build the same base64url-encoded cursor format the server emits so a
 * synthesized cursor round-trips through `session.messages({ before })`.
 * Server contract: `{ id, time }` JSON → base64url. See MessageV2.cursor.
 */
function synthesizeCursor(oldest: Item): string {
  const payload = JSON.stringify({ id: oldest.info.id, time: oldest.info.time.created })
  return Buffer.from(payload, "utf8").toString("base64url")
}

/** A proxy can strip X-Next-Cursor. Probe one more page if this one filled the requested limit. */
export function nextCursor(items: readonly Item[], limit: number, headers?: Headers) {
  if (limit === 0) return undefined
  const oldest = items.at(0)
  return headers?.get("X-Next-Cursor") ?? (oldest && items.length >= limit ? synthesizeCursor(oldest) : undefined)
}

export async function fetchMessagePage(
  client: KiloClient,
  input: {
    sessionID: string
    workspaceDir: string
    limit: number
    before?: string
    signal?: AbortSignal
    tail?: boolean | (() => Promise<boolean>)
  },
) {
  // limit: 0 is the server contract for "return every message".
  const full = input.limit === 0
  const read = async (before?: string) => {
    const result = await retry(() =>
      client.session.messages(
        { sessionID: input.sessionID, directory: input.workspaceDir, limit: input.limit, before },
        { throwOnError: true, signal: input.signal },
      ),
    )
    const items = result.data
    const cursor = nextCursor(items, input.limit, result.response.headers)
    return { items, cursor }
  }

  const fill = async (page: Awaited<ReturnType<typeof read>>, depth = 0): Promise<Awaited<ReturnType<typeof read>>> => {
    if (input.tail && !full && !input.before) {
      for (let index = page.items.length - 1; index > 0; index--) {
        const first = page.items.at(index)
        if (first?.info.role !== "user") continue
        const items = page.items.slice(index)
        const parents = new Set(items.filter((item) => item.info.role === "user").map((item) => item.info.id))
        const replies = items.map((item) => item.info).filter((info) => info.role === "assistant")
        // Show the newest complete turn first. Queued prompts and compaction
        // replies must still retain every reply's actual parent.
        if (!replies.length || !replies.every((info) => parents.has(info.parentID))) continue
        if ((await (typeof input.tail === "function" ? input.tail() : input.tail)) && !input.signal?.aborted) {
          return { items, cursor: synthesizeCursor(first) }
        }
        break
      }
    }
    if (page.items[0]?.info.role !== "assistant") return page
    if (depth >= FILL_LIMIT) return page
    if (!page.cursor || input.signal?.aborted) return page
    const next = await read(page.cursor)
    const items = [...next.items, ...page.items]
    return fill({ items, cursor: next.cursor }, depth + 1)
  }

  return fill(await read(input.before))
}
