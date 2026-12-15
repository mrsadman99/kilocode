import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import * as VsCode from "../../packages/kilo-vscode/script/sbom"
import { validate } from "./sbom/index"

const release = { version: "9.9.9", channel: "latest" }

async function scratch() {
  return fs.promises.mkdtemp(path.join(os.tmpdir(), "kilo-product-sbom-"))
}

function names(bom: any) {
  return bom.components.map((item: any) => item.name)
}

function scope(bom: any, name: string) {
  return bom.components.find((item: any) => item.name === name)?.scope
}

describe("vscode vsix", () => {
  test("maps every published vsce target to a CLI build", () => {
    expect(Object.keys(VsCode.TARGETS)).toHaveLength(8)
    expect(VsCode.TARGETS["alpine-x64"]).toBe("linux-x64-musl")
    expect(VsCode.TARGETS["win32-arm64"]).toBe("windows-arm64")
  })

  test("describes the embedded CLI target and bundled FFmpeg helper", async () => {
    const dir = await scratch()
    try {
      const file = path.join(dir, "kilo-vscode-linux-x64.vsix")
      await Bun.write(file, "vsix")
      const result = await VsCode.vsix({ file, target: "linux-x64", release })
      const bom = await Bun.file(result.sidecar).json()

      expect(await validate(bom)).toEqual([])
      expect(bom.metadata.properties).toContainEqual({ name: "kilocode:embedded:cli", value: "linux-x64" })
      expect(names(bom)).toContain("@ffmpeg-installer/linux-x64")
      expect(names(bom)).toContain("bubblewrap")
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  })

  test("does not claim a bundled FFmpeg helper on Windows ARM64", async () => {
    const dir = await scratch()
    try {
      const file = path.join(dir, "kilo-vscode-win32-arm64.vsix")
      await Bun.write(file, "vsix")
      const result = await VsCode.vsix({ file, target: "win32-arm64", release })
      const bom = await Bun.file(result.sidecar).json()

      expect(await validate(bom)).toEqual([])
      expect(names(bom).filter((name: string) => name.startsWith("@ffmpeg-installer/"))).toEqual([])
      expect(names(bom)).not.toContain("bubblewrap")
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  })

  test("rejects an unknown target instead of guessing a CLI build", async () => {
    const dir = await scratch()
    try {
      const file = path.join(dir, "kilo-vscode-solaris-sparc.vsix")
      await Bun.write(file, "vsix")
      await expect(VsCode.vsix({ file, target: "solaris-sparc", release })).rejects.toThrow(/Unknown VS Code target/)
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  })

  test("covers each packaged VSIX exactly once", async () => {
    const dir = await scratch()
    try {
      await Bun.write(path.join(dir, "kilo-vscode-darwin-arm64.vsix"), "a")
      await Bun.write(path.join(dir, "kilo-vscode-alpine-x64.vsix"), "b")
      const result = await VsCode.evidence({ dir, release, expected: 2 })

      expect(result.manifest.entries.map((entry) => entry.target).sort()).toEqual(["alpine-x64", "darwin-arm64"])
      expect(result.manifest.entries.every((entry) => entry.sbom && !entry.error)).toBe(true)
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  })
})
