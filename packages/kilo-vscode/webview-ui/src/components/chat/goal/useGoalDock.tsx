/** @jsxImportSource solid-js */

import { Show, createEffect, createSignal, onCleanup, type Accessor } from "solid-js"
import { Button } from "@kilocode/kilo-ui/button"
import { DropdownMenu } from "@kilocode/kilo-ui/dropdown-menu"
import { Icon } from "@kilocode/kilo-ui/icon"
import { IconButton } from "@kilocode/kilo-ui/icon-button"
import { PopoverPrimitive as Popover } from "@kilocode/kilo-ui/popover"
import { Tooltip } from "@kilocode/kilo-ui/tooltip"
import { useSession } from "../../../context/session"
import { useLanguage } from "../../../context/language"
import { useServer } from "../../../context/server"
import { useVSCode } from "../../../context/vscode"

interface GoalDockProps {
  actions: Accessor<boolean>
  working: Accessor<boolean>
  /** Set by the dock when it plans the trailing group itself. */
  compact?: Accessor<boolean | undefined>
  readonly?: boolean
}

export function useGoalDock(props: GoalDockProps) {
  const session = useSession()
  const language = useLanguage()
  const server = useServer()
  const vscode = useVSCode()
  const goal = () => session.currentSession()?.goal
  const working = props.working
  const actions = props.actions
  const status = () => goal()?.status ?? (goal()?.active ? "active" : "paused")
  const label = () => `${language.t("session.goal.label")}: ${language.t(`session.goal.${status()}`)}`
  const detach = () =>
    vscode.postMessage({
      type: "openGoalWindow",
      content: [label(), goal()?.text, goal()?.reason].filter(Boolean).join("\n\n"),
    })
  const [open, setOpen] = createSignal(false)
  const [pinned, pin] = createSignal<string>()
  const [preview, setPreview] = createSignal(false)
  const [row, setRow] = createSignal<HTMLDivElement>()
  const [lane, setLane] = createSignal<HTMLDivElement>()
  const [badge, setBadge] = createSignal<HTMLSpanElement>()
  const [text, setText] = createSignal<HTMLSpanElement>()
  const [compact, setCompact] = createSignal(false)

  createEffect(() => {
    if (!actions() || !goal()) setOpen(false)
  })

  createEffect(() => {
    if (!working() || !goal()?.active || session.currentSession()?.id !== pinned()) pin(undefined)
  })

  createEffect(() => {
    const container = row()
    const content = lane()
    const control = badge()
    const caption = text()
    if (
      !working() ||
      !goal()?.active ||
      !label() ||
      !container ||
      !content ||
      !control ||
      !caption ||
      typeof ResizeObserver === "undefined"
    )
      return
    const measure = () => {
      const icon = control.querySelector('[data-component="icon"]')
      if (!icon) return
      const css = getComputedStyle(control)
      const gap = Number.parseFloat(css.getPropertyValue("--goal-label-gap")) || 0
      const padding = Number.parseFloat(css.paddingLeft) + Number.parseFloat(css.paddingRight)
      const required = icon.getBoundingClientRect().width + caption.scrollWidth + gap + padding
      const available = container.getBoundingClientRect().right - content.getBoundingClientRect().right + 8
      setCompact(container.clientWidth === 0 || required > available + 1)
    }
    const observer = new ResizeObserver(measure)
    for (const el of [container, content, control, caption]) observer.observe(el)
    onCleanup(() => observer.disconnect())
    measure()
  })

  const detail = () => (
    <div class="session-goal-tooltip">
      <span>{label()}</span>
      <span>{goal()?.text}</span>
      <Show when={goal()?.reason}>
        <span>{goal()?.reason}</span>
      </Show>
    </div>
  )

  const control = () => (
    <Show when={goal()}>
      {(goal) => (
        <DropdownMenu
          open={open()}
          onOpenChange={(value) => setOpen(actions() && value)}
          placement="top-end"
          gutter={6}
        >
          <Tooltip value={detail()} placement="top">
            <DropdownMenu.Trigger
              as={Button}
              variant="ghost"
              size="small"
              class="session-goal-action"
              disabled={props.readonly || !actions()}
              aria-label={label()}
            >
              <Icon name="target" size="small" />
              {language.t("session.goal.label")}
              <Icon name="chevron-down" size="small" />
            </DropdownMenu.Trigger>
          </Tooltip>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="session-goal-menu">
              <DropdownMenu.Group>
                <DropdownMenu.GroupLabel class="session-goal-menu-state">
                  {language.t(`session.goal.${status()}`)}
                </DropdownMenu.GroupLabel>
                <div class="session-goal-menu-title">{goal().text}</div>
                <Show when={goal().reason}>
                  <div class="session-goal-menu-title">{goal().reason}</div>
                </Show>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={detach}>
                  <Icon name="external-link" size="small" />
                  <DropdownMenu.ItemLabel>{language.t("session.goal.openWindow")}</DropdownMenu.ItemLabel>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  disabled={props.readonly || !actions() || !server.isConnected()}
                  onSelect={() => session.sendCommand("goal", goal().active ? "pause" : "resume")}
                >
                  <Icon name={goal().active ? "stop" : "play"} size="small" />
                  <DropdownMenu.ItemLabel>
                    {language.t(
                      goal().active
                        ? "session.goal.pause"
                        : status() === "complete"
                          ? "session.goal.restart"
                          : "session.goal.resume",
                    )}
                  </DropdownMenu.ItemLabel>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  disabled={props.readonly || !actions() || !server.isConnected()}
                  onSelect={() => session.sendCommand("goal", "clear")}
                >
                  <Icon name="trash" size="small" />
                  <DropdownMenu.ItemLabel>{language.t("session.goal.clear")}</DropdownMenu.ItemLabel>
                </DropdownMenu.Item>
              </DropdownMenu.Group>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu>
      )}
    </Show>
  )

  return {
    control,
    row: setRow,
    lane: setLane,
    running: () => working() && goal()?.active,
    status: () => (
      <Show when={working() && goal()?.active}>
        <Popover
          open={!!pinned()}
          onOpenChange={(next) => next && pin(session.currentSession()?.id)}
          modal={false}
          placement="top-end"
          gutter={6}
        >
          <Tooltip class="session-goal-status" value={detail()} placement="top" forceOpen={preview() && !pinned()}>
            <Popover.Trigger
              class="session-goal-trigger"
              aria-label={label()}
              aria-description={goal()?.text}
              onFocus={(event) =>
                setPreview(
                  event.currentTarget.matches(":focus-visible") &&
                    !(event.relatedTarget instanceof Element && event.relatedTarget.closest(".session-goal-panel")),
                )
              }
              onBlur={() => setPreview(false)}
            >
              <span
                class="session-goal-status-content"
                ref={setBadge}
                data-compact={(props.compact?.() ?? compact()) ? "" : undefined}
              >
                <Icon name="target" size="small" />
                <span class="session-goal-status-label" ref={setText} aria-hidden="true">
                  {label()}
                </span>
              </span>
            </Popover.Trigger>
          </Tooltip>
          <Popover.Portal>
            <Popover.Content
              data-component="popover-content"
              class="session-goal-panel"
              aria-label={label()}
              onInteractOutside={(event) => event.preventDefault()}
            >
              <div class="session-goal-panel-body">
                <div class="session-goal-panel-header">
                  <strong>{label()}</strong>
                  <IconButton
                    icon="close"
                    variant="ghost"
                    aria-label={language.t("common.close")}
                    onClick={() => pin(undefined)}
                  />
                </div>
                <div class="session-goal-panel-text">
                  <div>{goal()?.text}</div>
                  <Show when={goal()?.reason}>{(reason) => <p>{reason()}</p>}</Show>
                </div>
                <Button variant="secondary" size="small" onClick={detach}>
                  {language.t("session.goal.openWindow")}
                </Button>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover>
      </Show>
    ),
  }
}
