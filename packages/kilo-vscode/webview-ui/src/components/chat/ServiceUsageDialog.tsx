/**
 * Detailed per-session service-call usage view.
 *
 * Lists every service LLM call (auto title, branch naming, commit message,
 * enhance prompt, plan followup, project copy) attributed to the session with
 * its model + reasoning effort, tokens, cost, timestamp, and status, plus an
 * aggregate total. Opened from the TaskHeader usage button.
 */

import { Component, For, Show, createMemo, onMount } from "solid-js"
import { Dialog } from "@kilocode/kilo-ui/dialog"
import { Icon } from "@kilocode/kilo-ui/icon"
import { IconButton } from "@kilocode/kilo-ui/icon-button"
import { Spinner } from "@kilocode/kilo-ui/spinner"
import { Tooltip } from "@kilocode/kilo-ui/tooltip"
import { useDialog } from "@kilocode/kilo-ui/context/dialog"
import { useLanguage } from "../../context/language"
import { useProvider } from "../../context/provider"
import { useServiceUsage } from "../../context/service-usage"
import { modelUsageName } from "../../context/model-usage"
import { formatCompactCount } from "../../utils/format"
import type { SessionServiceUsage } from "../../types/messages"

type Entry = SessionServiceUsage["entries"][number]

const KIND_KEYS: Record<string, string> = {
  title: "serviceUsage.kind.title",
  "branch-name": "serviceUsage.kind.branchName",
  "commit-message": "serviceUsage.kind.commitMessage",
  "enhance-prompt": "serviceUsage.kind.enhancePrompt",
  "project-copy": "serviceUsage.kind.projectCopy",
  "plan-followup": "serviceUsage.kind.planFollowup",
}

export const ServiceUsageDialog: Component<{ sessionID: string }> = (props) => {
  const dialog = useDialog()
  const language = useLanguage()
  const provider = useProvider()
  const usage = useServiceUsage()

  onMount(() => usage.refresh(props.sessionID))

  const money = createMemo(
    () =>
      new Intl.NumberFormat(language.locale(), {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 2,
        maximumFractionDigits: 6,
      }),
  )
  const cost = (value: number) => {
    const amount = Math.max(0, Number.isFinite(value) ? value : 0)
    if (amount > 0 && amount < 0.000001) return "<$0.000001"
    return money().format(amount)
  }
  const count = (value: number) => value.toLocaleString(language.locale())
  const compact = formatCompactCount

  const kind = (value: string) => {
    const key = KIND_KEYS[value]
    return key ? language.t(key) : value
  }

  const name = (entry: Entry) => modelUsageName(entry, provider.providers())

  const variant = (entry: Entry) =>
    entry.variant ? entry.variant.charAt(0).toUpperCase() + entry.variant.slice(1) : language.t("common.default")

  const entries = createMemo(() => usage.usage()?.entries ?? [])
  const totals = createMemo(() => usage.usage()?.totals)

  return (
    <Dialog
      size="normal"
      title={
        <IconButton
          tabIndex={-1}
          icon="arrow-left"
          variant="ghost"
          onClick={() => dialog.close()}
          aria-label={language.t("common.goBack")}
        />
      }
      transition
    >
      <div data-component="service-usage">
        <div data-slot="service-usage-header">
          <span data-slot="service-usage-title">{language.t("serviceUsage.title")}</span>
          <Tooltip value={language.t("promptTimeline.refresh")} placement="bottom">
            <IconButton
              icon="reset"
              size="small"
              variant="ghost"
              onClick={() => usage.refresh(props.sessionID)}
              aria-label={language.t("promptTimeline.refresh")}
            />
          </Tooltip>
        </div>
        <Show when={usage.loading() && entries().length === 0}>
          <div data-slot="service-usage-loading">
            <Spinner />
          </div>
        </Show>
        <Show when={!usage.loading() && entries().length === 0}>
          <div data-slot="service-usage-empty">{language.t("serviceUsage.empty")}</div>
        </Show>
        <Show when={totals()}>
          {(sum) => (
            <div data-slot="service-usage-totals">
              <span>
                {sum().calls} {language.t("serviceUsage.calls")}
              </span>
              <span>{cost(sum().cost)}</span>
              <span>
                <Icon name="arrow-up" size="small" />
                {compact(sum().tokens.input)}
              </span>
              <span>
                <Icon name="arrow-down-to-line" size="small" />
                {compact(sum().tokens.output)}
              </span>
            </div>
          )}
        </Show>
        <div data-slot="service-usage-list" class="kilo-scrollbar">
          <For each={entries()}>
            {(entry) => (
              <div data-slot="service-usage-entry" data-status={entry.status}>
                <div data-slot="service-usage-entry-head">
                  <span data-slot="service-usage-kind">{kind(entry.kind)}</span>
                  <Tooltip
                    value={
                      <div style={{ "text-align": "left", "white-space": "nowrap" }}>
                        <div>{`${entry.providerID}/${entry.modelID}`}</div>
                        <div>{`${language.t("prompt.thinking.tooltip")}: ${variant(entry)}`}</div>
                      </div>
                    }
                    placement="bottom"
                  >
                    <span data-slot="service-usage-model">{name(entry)}</span>
                    <span data-slot="service-usage-variant">{variant(entry)}</span>
                  </Tooltip>
                  <span data-slot="service-usage-status" data-status={entry.status}>
                    <Icon name={entry.status === "error" ? "close" : "check"} size="small" />
                  </span>
                </div>
                <div data-slot="service-usage-meta">
                  <span>
                    {language.t("serviceUsage.in")} {count(entry.tokens.input)} · {language.t("serviceUsage.out")}{" "}
                    {count(entry.tokens.output)} · {language.t("serviceUsage.reason")} {count(entry.tokens.reasoning)}
                  </span>
                  <span>
                    {language.t("serviceUsage.cache")} R {count(entry.tokens.cache.read)} · W{" "}
                    {count(entry.tokens.cache.write)}
                  </span>
                </div>
                <div data-slot="service-usage-meta">
                  <span>{cost(entry.cost)}</span>
                  <Show when={entry.steps > 1}>
                    <span>{language.t("serviceUsage.steps", { count: String(entry.steps) })}</span>
                  </Show>
                  <span>{new Date(entry.time.created).toLocaleString(language.locale())}</span>
                </div>
              </div>
            )}
          </For>
        </div>
      </div>
    </Dialog>
  )
}
