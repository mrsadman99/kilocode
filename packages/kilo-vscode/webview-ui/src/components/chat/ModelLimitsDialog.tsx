/**
 * ModelLimitsDialog — a focused view of the usage limits available for the
 * currently selected model. Reuses the provider-usage window formatting shared
 * with the Profile page, but scopes the list to the active model's provider.
 */

import { Component, For, Show, createMemo, onMount } from "solid-js"
import { Dialog } from "@kilocode/kilo-ui/dialog"
import { Button } from "@kilocode/kilo-ui/button"
import { Card, CardActions, CardDescription, CardHeader, CardTitle } from "@kilocode/kilo-ui/card"
import { Progress } from "@kilocode/kilo-ui/progress"
import { Spinner } from "@kilocode/kilo-ui/spinner"
import { Tag } from "@kilocode/kilo-ui/tag"
import { formatWindow, windowLabel, windowProgress } from "@kilocode/kilo-gateway/provider-usage"
import type { ProviderUsageSnapshot } from "@kilocode/sdk/v2/client"
import { useSession } from "../../context/session"
import { useServer } from "../../context/server"
import { useLanguage } from "../../context/language"
import { useVSCode } from "../../context/vscode"
import { localeToBcp47 } from "../../context/language-utils"

type Language = ReturnType<typeof useLanguage>

const labels = (language: Language) => ({
  unlimited: language.t("profile.usage.status.unlimited"),
  notInPlan: language.t("profile.usage.status.notInPlan"),
  unknown: language.t("profile.usage.status.unknown"),
  exhausted: language.t("profile.usage.status.exhausted"),
  used: (value: string) => language.t("profile.usage.window.used", { value }),
  remaining: (value: string) => language.t("profile.usage.window.remaining", { value }),
  remainingOf: (value: string, limit: string) => language.t("profile.usage.window.remainingOf", { value, limit }),
  usedOf: (value: string, limit: string) => language.t("profile.usage.window.usedOf", { value, limit }),
  quota: language.t("profile.usage.window.quota"),
  daily: language.t("profile.usage.window.daily"),
  weekly: language.t("profile.usage.window.weekly"),
  monthly: language.t("profile.usage.window.monthly"),
  hours: (count: number) => language.t("profile.usage.window.hours", { count: String(count) }),
  days: (count: number) => language.t("profile.usage.window.days", { count: String(count) }),
  weeks: (count: number) => language.t("profile.usage.window.weeks", { count: String(count) }),
  months: (count: number) => language.t("profile.usage.window.months", { count: String(count) }),
  shared: language.t("profile.usage.window.shared"),
  scoped: (resource: string, period: string) => language.t("profile.usage.window.scoped", { resource, period }),
})

const source = (item: ProviderUsageSnapshot, language: Language) => {
  if (item.sourceKind === "kilo_managed") return "Kilo Gateway"
  return language.t("profile.usage.source.direct")
}

const SnapshotCard: Component<{ item: ProviderUsageSnapshot; onOpen: (url: string) => void }> = (props) => {
  const language = useLanguage()
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle icon={false} role="heading" aria-level={3}>
            {props.item.providerLabel}
          </CardTitle>
          <CardDescription>{props.item.planLabel}</CardDescription>
        </div>
        <Tag>{source(props.item, language)}</Tag>
      </CardHeader>

      <Show when={props.item.fetchState !== "ready"}>
        <p class="provider-usage-notice">{language.t("profile.usage.state.unavailable")}</p>
      </Show>

      <Show when={props.item.fetchState === "ready" && props.item.windows.length === 0}>
        <CardDescription>{language.t("profile.usage.state.empty")}</CardDescription>
      </Show>

      <div class="provider-usage-resources">
        <For each={props.item.windows}>
          {(window) => {
            const progress = () => windowProgress(window)
            const value = () => formatWindow(window, labels(language))
            const title = () => windowLabel(window, labels(language))
            return (
              <div class="provider-usage-row">
                <Show when={progress() !== undefined}>
                  <Progress
                    value={progress()}
                    minValue={0}
                    maxValue={100}
                    showValueLabel
                    getValueLabel={value}
                    aria-label={`${title()}: ${value()}`}
                    aria-valuetext={value()}
                  >
                    {title()}
                  </Progress>
                </Show>
                <Show when={progress() === undefined}>
                  <div class="provider-usage-summary">
                    <span>{title()}</span>
                    <strong>{value()}</strong>
                  </div>
                </Show>
                <Show when={window.resetAt}>
                  {(reset) => (
                    <CardDescription>
                      {language.t("profile.usage.reset", {
                        date: new Date(reset()).toLocaleString(localeToBcp47(language.locale())),
                      })}
                    </CardDescription>
                  )}
                </Show>
              </div>
            )
          }}
        </For>
      </div>

      <Show when={props.item.managementUrl}>
        {(url) => (
          <CardActions>
            <Button
              variant="secondary"
              size="small"
              onClick={() => props.onOpen(url())}
              aria-label={language.t("profile.usage.action.managePlan", { plan: props.item.planLabel })}
            >
              {language.t("profile.usage.action.manage")}
            </Button>
          </CardActions>
        )}
      </Show>
    </Card>
  )
}

export const ModelLimitsDialog: Component = () => {
  const session = useSession()
  const server = useServer()
  const language = useLanguage()
  const vscode = useVSCode()

  const current = createMemo(() => session.selected())

  const snapshots = () => {
    const cur = current()
    const items = (server.providerUsage()?.items ?? []).filter(
      (item) => item.fetchState === "ready" || item.fetchState === "stale",
    )
    if (!cur) return items
    return [...items].sort((a, b) => Number(a.providerID !== cur.providerID) - Number(b.providerID !== cur.providerID))
  }

  onMount(() => {
    if (server.providerUsage() === undefined) server.requestProviderUsage()
  })

  const open = (url: string) => vscode.postMessage({ type: "openExternal", url })

  const modelLabel = () => {
    const c = current()
    return c ? `${c.providerID}/${c.modelID}` : undefined
  }

  return (
    <Dialog
      title={language.t("limits.title")}
      description={modelLabel()}
      class="model-limits-dialog"
    >
      <div class="provider-usage-list">
        <div class="model-limits-refresh">
          <Button
            variant="ghost"
            size="small"
            onClick={() => server.refreshProviderUsage()}
            disabled={server.providerUsageLoading()}
          >
            {server.providerUsageLoading() ? (
              <Spinner style={{ width: "14px", height: "14px" }} />
            ) : (
              `↻ ${language.t("common.refresh")}`
            )}
          </Button>
        </div>
        <Show
          when={!server.providerUsageLoading() || server.providerUsage() !== undefined}
          fallback={
            <div class="provider-usage-loading" role="status" aria-label={language.t("limits.title")}>
              <Spinner />
            </div>
          }
        >
          <Show when={server.providerUsageError()}>
            {(error) => (
              <Card variant="warning" role="alert">
                <CardDescription>{error()}</CardDescription>
              </Card>
            )}
          </Show>
          <Show
            when={snapshots().length > 0}
            fallback={
              <Show when={!server.providerUsageLoading()}>
                <Card>
                  <CardDescription>{language.t("limits.empty")}</CardDescription>
                </Card>
              </Show>
            }
          >
            <For each={snapshots()}>{(item) => <SnapshotCard item={item} onOpen={open} />}</For>
          </Show>
        </Show>
      </div>
    </Dialog>
  )
}
