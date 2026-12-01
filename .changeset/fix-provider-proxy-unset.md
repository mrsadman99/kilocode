---
"@kilocode/cli": patch
---

Fix connecting a provider (for example OpenAI) failing with "Unexpected server error" when the global config has no entry for that provider. Clearing a per-provider proxy that is not set is now a no-op instead of crashing the config update.