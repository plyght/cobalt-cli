import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { entryPoint, install, newer } from "./updater.ts";

test("updates only go forward across stable numeric versions", () => {
  expect(newer("0.10.0", "0.9.9")).toBe(true);
  expect(newer("1.0.0", "0.99.99")).toBe(true);
  expect(newer("1.2.4", "1.2.3")).toBe(true);
  expect(newer("1.2.4", "1.2.4")).toBe(false);
  expect(newer("1.0.1", "1.1.0")).toBe(false);
  for (const value of ["01.1.1", "1.1.1-rc.1", "../../1.2.3", "1.2"])
    expect(() => newer(value, "0.1.0")).toThrow();
});

test("updates from a managed version replace the original command", () => {
  const exe = "/opt/local/bin/cobalt";
  expect(entryPoint(exe)).toBe(exe);
  expect(
    entryPoint("/opt/local/lib/cobalt-releases/v1.2.3-abcdef/bin/cobalt"),
  ).toBe(exe);
  expect(() => entryPoint("/tmp/other")).toThrow();
});

test("a checksum mismatch or unsafe tarball leaves the installed CLI intact", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cobalt-update-")));
  const current = join(root, "bin/cobalt");
  try {
    await mkdir(join(root, "bin"));
    await writeFile(current, "original");
    await expect(
      install(current, "1.0.1", new Uint8Array([1]), "sha256:bad"),
    ).rejects.toThrow("checksum");
    expect(await readdir(root)).toEqual(["bin"]);
    await mkdir(join(root, "payload/bin"), { recursive: true });
    await symlink(current, join(root, "payload/bin/cobalt"));
    const archive = execFileSync(
      "/usr/bin/tar",
      ["-czf", "-", "-C", join(root, "payload"), "bin"],
      { env: { ...process.env, COPYFILE_DISABLE: "1" } },
    );
    const sha = "sha256:" + createHash("sha256").update(archive).digest("hex");
    await expect(install(current, "1.0.1", archive, sha)).rejects.toThrow(
      "link",
    );
    expect(await readFile(current, "utf8")).toBe("original");
    expect(await readdir(join(root, "lib/cobalt-releases"))).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
