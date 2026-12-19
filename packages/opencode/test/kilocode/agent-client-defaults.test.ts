import { describe, expect, test } from "bun:test"
import * as KiloAgent from "@/kilocode/agent"
import { Permission } from "@/permission"

const flags = { experimentalSharedAgentBoard: false }

function withClient<T>(client: string, fn: () => T): T {
  const prev = process.env.KILO_CLIENT
  process.env.KILO_CLIENT = client
  try {
    return fn()
  } finally {
    if (prev === undefined) delete process.env.KILO_CLIENT
    else process.env.KILO_CLIENT = prev
  }
}

function editDefault(client: string) {
  return withClient(client, () =>
    KiloAgent.prepare({}, flags).defaultsPatch.findLast((rule) => rule.permission === "edit"),
  )
}

describe("client-keyed agent permission defaults", () => {
  test("vscode and cli do not add an edit default", () => {
    expect(editDefault("vscode")).toBeUndefined()
    expect(editDefault("cli")).toBeUndefined()
  })

})
