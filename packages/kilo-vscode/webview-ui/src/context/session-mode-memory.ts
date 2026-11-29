import { createSignal, onCleanup } from "solid-js"
import type { ExtensionMessage, ModelSelection, WebviewMessage } from "../types/messages"

type Memory = Record<string, Record<string, ModelSelection>>

/**
 * Per-project, per-mode last-used model memory.
 *
 * Remembers the model a user last chose for a mode (agent) within a project
 * directory, persisted in extension globalState, so a new chat, fork, or mode
 * switch in the same project restores it instead of the global default.
 */
export function createModeMemory(
  directory: () => string,
  post: (message: WebviewMessage) => void,
  listen: (handler: (message: ExtensionMessage) => void) => () => void,
) {
  const [memory, setMemory] = createSignal<Memory>({})

  const unsub = listen((message) => {
    if (message.type !== "modeMemoryLoaded") return
    setMemory(message.memory)
  })
  post({ type: "requestModeMemory" })
  onCleanup(unsub)

  const get = (agent: string): ModelSelection | null => {
    const dir = directory()
    return dir ? (memory()[dir]?.[agent] ?? null) : null
  }

  const remember = (agent: string, model: ModelSelection) => {
    const dir = directory()
    if (!dir) return
    setMemory({ ...memory(), [dir]: { ...memory()[dir], [agent]: model } })
    post({ type: "persistModeMemory", directory: dir, agent, providerID: model.providerID, modelID: model.modelID })
  }

  return { get, remember }
}
