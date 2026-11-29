import { validateModeMemory } from "../provider-actions"

export type ModeMemoryMessage =
  | { type: "persistModeMemory"; directory: string; agent: string; providerID: string; modelID: string }
  | { type: "requestModeMemory" }

export function isModeMemoryMessage(message: { type: string }): message is ModeMemoryMessage {
  return message.type === "persistModeMemory" || message.type === "requestModeMemory"
}

/**
 * Persist and load the per-project, per-mode last-used model memory in
 * extension globalState. Routed early (before the main message switch) so the
 * switch's complexity budget is not consumed by these two handlers.
 */
export async function handleModeMemoryMessage(
  message: ModeMemoryMessage,
  context:
    | { globalState: { get: (key: string) => unknown; update: (key: string, value: unknown) => Thenable<void> } }
    | undefined,
  post: (message: unknown) => void,
): Promise<void> {
  if (message.type === "requestModeMemory") {
    post({ type: "modeMemoryLoaded", memory: validateModeMemory(context?.globalState.get("modeMemory")) })
    return
  }
  const memory = validateModeMemory(context?.globalState.get("modeMemory"))
  const modes = memory[message.directory] ?? {}
  memory[message.directory] = {
    ...modes,
    [message.agent]: { providerID: message.providerID, modelID: message.modelID },
  }
  await context?.globalState.update("modeMemory", memory)
}
