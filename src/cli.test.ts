import { expect, test } from "bun:test";
import { join } from "node:path";
import { selectItems } from "./media.ts";

const exe = join(import.meta.dir, "../zig-out/bin/cobalt");
function cli(...args: string[]) {
  const p = Bun.spawnSync([exe, ...args], {
    cwd: "/",
    env: { PATH: "/usr/bin:/bin" },
  });
  return {
    code: p.exitCode,
    out: p.stdout.toString(),
    error: p.stderr.toString(),
  };
}

test("CLI separates diagnostics, help, and results", () => {
  const help = cli("--help");
  expect(help.code).toBe(0);
  expect(help.out).toContain("--quality");
  expect(help.error).toBe("");
  const typo = cli("--quailty", "720");
  expect(typo.code).toBe(2);
  expect(typo.out).toBe("");
  expect(typo.error).toContain("--quality");
});

test("bundled Cobalt rejects an unsupported site without a global Node installation", () => {
  const result = cli("--json", "https://example.invalid/video");
  expect(result.code).toBe(1);
  expect(result.out).toBe("");
  expect(result.error).toContain("Unsupported link");
});

test("gallery selection is one-based and rejects missing items", () => {
  const picker = [{ url: "a" }, { url: "b" }];
  const post = { status: "picker", picker };
  expect(selectItems(post)).toEqual(picker);
  expect(selectItems(post, 2)).toEqual([picker[1]]);
  expect(() => selectItems(post, 3)).toThrow("2 items");
  expect(() => selectItems({ status: "picker", picker: [] })).toThrow(
    "No downloadable media",
  );
});

test("bundled native sandbox loads in the private runtime", () => {
  const dir = join(import.meta.dir, "../zig-out/lib/cobalt");
  const proc = Bun.spawnSync(
    [
      join(dir, "node"),
      "--no-node-snapshot",
      "-e",
      'const {Isolate}=require("./isolated-vm.node").ivm; const isolate=new Isolate(); console.log(isolate.createContextSync().evalSync("6*7"));isolate.dispose();',
    ],
    { cwd: dir },
  );
  expect(proc.exitCode).toBe(0);
  expect(proc.stdout.toString().trim()).toBe("42");
});
