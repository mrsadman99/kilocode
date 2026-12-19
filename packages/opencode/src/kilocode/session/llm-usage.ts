import { Effect } from "effect"
import * as Stream from "effect/Stream"
import type { LLMEvent } from "@opencode-ai/llm"
import type { Provider } from "@/provider/provider"
import { Session } from "@/session/session"

export namespace KiloLLMUsage {
  // Taps an LLMEvent stream and emits a `message=stream` completion log carrying
  // per-request tokens and cost for every `step-finish` event (one step-finish ==
  // one provider request). Events pass through unchanged; the tap never fails.
  export const observe = (input: {
    events: Stream.Stream<LLMEvent, unknown>
    sessionID: string
    model: Provider.Model
    provider: Provider.Info
    agent: { name: string; mode: string }
    small?: boolean
  }) =>
    input.events.pipe(
      Stream.tap((event) =>
        Effect.suspend(() => {
          if (event.type !== "step-finish") return Effect.void
          if (event.usage == null) return Effect.void
          const usage = Session.getUsage({
            model: input.model,
            usage: event.usage,
            metadata: event.providerMetadata,
            provider: input.provider,
          })
          return Effect.logInfo("stream", {
            providerID: input.model.providerID,
            modelID: input.model.id,
            "session.id": input.sessionID,
            small: (input.small ?? false).toString(),
            agent: input.agent.name,
            mode: input.agent.mode,
            "step.index": event.index,
            "tokens.input": usage.tokens.input,
            "tokens.output": usage.tokens.output,
            "tokens.reasoning": usage.tokens.reasoning,
            "tokens.cache.read": usage.tokens.cache.read,
            "tokens.cache.write": usage.tokens.cache.write,
            "tokens.total": usage.tokens.total ?? 0,
            cost: usage.cost,
          })
        }),
      ),
    )
}
