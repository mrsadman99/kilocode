---
"@kilocode/cli": patch
---

Stop a chat turn from hanging forever when a model provider streams part of a response and then goes silent. A conservative mid-stream idle backstop now ends a stalled turn with an error instead of leaving the session stuck. Tune or disable the guard with the provider `chunkTimeout` option.