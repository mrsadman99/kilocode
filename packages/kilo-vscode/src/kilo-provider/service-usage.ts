import * as vscode from "vscode"
import type { KiloConnectionService } from "../services/cli-backend"
import type { SessionServiceUsageLoadedMessage } from "../../webview-ui/src/types/messages"

/**
 * Handle the requestSessionServiceUsage webview message on a dedicated
 * listener, keeping the main KiloProvider message switch (which sits at its
 * complexity budget) untouched. Mirrors the watchPromptTimeline pattern.
 */
export function watchServiceUsage(
  webview: vscode.Webview,
  deps: {
    connection: KiloConnectionService
    directory: (sessionID: string) => string | undefined
    post: (message: SessionServiceUsageLoadedMessage) => void
  },
): vscode.Disposable {
  return webview.onDidReceiveMessage((message: { type?: string; sessionID?: string; requestID?: string }) => {
    if (message?.type !== "requestSessionServiceUsage") return
    const sessionID = message.sessionID
    const requestID = message.requestID
    if (!sessionID || !requestID) return
    const directory = deps.directory(sessionID)
    deps.connection
      .getClientAsync(directory)
      .then((client) => client.kilocode.sessionServiceUsage({ sessionID, directory }, { throwOnError: true }))
      .then((response) => deps.post({ type: "sessionServiceUsageLoaded", sessionID, requestID, data: response.data }))
      .catch((error: unknown) => {
        console.warn("[Kilo New] Failed to load session service usage:", error)
        deps.post({ type: "sessionServiceUsageLoaded", sessionID, requestID })
      })
  })
}
