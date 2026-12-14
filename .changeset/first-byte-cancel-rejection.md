---
"@kilocode/cli": patch
---

Fix a crash when a provider accepts a request but sends no response data before the first-byte timeout and the runtime rejects the stream cancellation (Bun 1.4). The timeout now surfaces as a regular provider stream error instead of an unhandled promise rejection.
