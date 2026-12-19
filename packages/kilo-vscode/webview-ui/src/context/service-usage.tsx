/**
 * Service usage context
 *
 * On-demand fetch of the per-session service-call usage ledger (auto title,
 * branch naming, commit message, enhance prompt, plan followup). Requests are
 * correlated by requestID; the listener is registered at provider setup (not
 * in onMount) so early responses are never missed.
 */

import { createContext, useContext, createSignal, onCleanup } from "solid-js"
import type { ParentComponent, Accessor } from "solid-js"
import { useVSCode } from "./vscode"
import type { ExtensionMessage, SessionServiceUsage } from "../types/messages"

interface ServiceUsageContextValue {
  /** Ledger for the current session; undefined until the first response. */
  usage: Accessor<SessionServiceUsage | undefined>
  loading: Accessor<boolean>
  refresh: (sessionID: string | undefined) => void
}

const ServiceUsageContext = createContext<ServiceUsageContextValue>()

export const ServiceUsageProvider: ParentComponent = (props) => {
  const vscode = useVSCode()
  const [usage, setUsage] = createSignal<SessionServiceUsage | undefined>()
  const [loading, setLoading] = createSignal(false)
  const [pending, setPending] = createSignal<{ sessionID: string; requestID: string } | undefined>()

  const unsubscribe = vscode.onMessage((message: ExtensionMessage) => {
    if (message.type !== "sessionServiceUsageLoaded") return
    const request = pending()
    if (!request || request.requestID !== message.requestID) return
    setPending(undefined)
    setLoading(false)
    // Keep the last good ledger when a refresh fails (host posts no data).
    if (message.data != null) setUsage(message.data)
  })

  onCleanup(unsubscribe)

  const refresh = (sessionID: string | undefined) => {
    if (!sessionID) return
    const requestID = crypto.randomUUID()
    setPending({ sessionID, requestID })
    setLoading(true)
    vscode.postMessage({ type: "requestSessionServiceUsage", sessionID, requestID })
  }

  return (
    <ServiceUsageContext.Provider value={{ usage, loading, refresh }}>{props.children}</ServiceUsageContext.Provider>
  )
}

export function useServiceUsage() {
  const context = useContext(ServiceUsageContext)
  if (!context) throw new Error("useServiceUsage must be used within ServiceUsageProvider")
  return context
}
