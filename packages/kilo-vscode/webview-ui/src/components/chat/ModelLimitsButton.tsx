/**
 * ModelLimitsButton — a small trigger after the reasoning-effort selector that
 * opens the ModelLimitsDialog with usage limits for the current model.
 */

import { Component } from "solid-js"
import { IconButton } from "@kilocode/kilo-ui/icon-button"
import { Tooltip } from "@kilocode/kilo-ui/tooltip"
import { useDialog } from "@kilocode/kilo-ui/context/dialog"
import { useLanguage } from "../../context/language"
import { ModelLimitsDialog } from "./ModelLimitsDialog"

export const ModelLimitsButton: Component = () => {
  const dialog = useDialog()
  const language = useLanguage()

  return (
    <Tooltip value={language.t("prompt.action.limits")} placement="top" openDelay={0}>
      <IconButton
        icon="gauge"
        variant="ghost"
        size="small"
        onClick={() => dialog.show(() => <ModelLimitsDialog />)}
        aria-label={language.t("prompt.action.limits")}
      />
    </Tooltip>
  )
}
