import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

function checkVersion(cargo: string, tag?: string): number {
  const dir = mkdtempSync(join(tmpdir(), "wa-version-"));
  mkdirSync(join(dir, "src-tauri"));
  const json = JSON.stringify({ version: "1.2.3" }, null, 2);
  writeFileSync(join(dir, "package.json"), json);
  writeFileSync(join(dir, "src-tauri/tauri.conf.json"), json);
  writeFileSync(
    join(dir, "src-tauri/Cargo.toml"),
    `[package]\nname = "x"\nversion = "${cargo}"\n\n[dependencies]\nversion = "9"\n`,
  );
  const args = ["bash", join(root, "scripts/check-version.sh"), ...(tag ? [tag] : [])];
  const result = Bun.spawnSync(args, { env: { ...process.env, WA_ROOT: dir } });
  rmSync(dir, { recursive: true, force: true });
  return result.exitCode ?? -1;
}

describe("instaladores", () => {
  test("la comprobación de versiones falla si algo no coincide", () => {
    expect(checkVersion("1.2.3")).toBe(0);
    expect(checkVersion("1.2.3", "v1.2.3")).toBe(0);
    expect(checkVersion("1.2.4")).not.toBe(0);
    expect(checkVersion("1.2.3", "v1.2.4")).not.toBe(0);
  });

  test("los scripts tienen sintaxis válida", () => {
    const scripts = [
      "build-macos.sh",
      "check-version.sh",
      "linux/whatsapp.sh",
    ];
    for (const script of scripts) {
      expect(Bun.spawnSync(["bash", "-n", join(root, "scripts", script)]).exitCode).toBe(0);
    }
  });

  test("la publicación solo se lanza a mano o por etiqueta y fija las acciones por SHA", () => {
    const workflow = read(".github/workflows/release.yml");
    expect(workflow).not.toContain("pull_request");
    expect(workflow).not.toContain("branches:");
    for (const [, ref] of workflow.matchAll(/uses: [^@\s]+@(\S+)/g)) {
      expect(ref).toMatch(/^[0-9a-f]{40}$/);
    }
  });
});
