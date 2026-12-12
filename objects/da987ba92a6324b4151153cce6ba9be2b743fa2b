import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";

const repository = "plyght/cobalt-cli";
export const assetName = "cobalt-macos-arm64.tar.gz";
const releases = "cobalt-releases";

function parseVersion(version: string) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
    throw new Error("Expected a stable version in the form X.Y.Z.");
  return version.split(".").map(BigInt);
}

export function newer(candidate: string, current: string) {
  const a = parseVersion(candidate),
    b = parseVersion(current);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

export function entryPoint(executable: string) {
  const root = dirname(dirname(executable));
  if (join(root, "bin", "cobalt") !== executable)
    throw new Error("Unexpected installation layout.");
  if (
    basename(dirname(root)) !== releases ||
    basename(dirname(dirname(root))) !== "lib"
  )
    return executable;
  return join(root, "../../..", "bin", "cobalt");
}

export function validateArchive(archive: string) {
  const list = (flags: string) =>
    execFileSync("/usr/bin/tar", [flags, archive], {
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
    })
      .trimEnd()
      .split("\n");
  const names = list("-tzf");
  const entries = list("-tvzf");
  if (
    names.length !== entries.length ||
    entries.some((line) => !/^[-d]/.test(line))
  )
    throw new Error("Release contains a link or special file.");
  const files = new Set<string>();
  for (const name of names) {
    const path = name.replace(/^\.\//, "").replace(/\/$/, "");
    if (
      !["bin", "bin/cobalt", "lib", "lib/cobalt"].includes(path) &&
      !path.startsWith("lib/cobalt/")
    )
      throw new Error("Unexpected path in release.");
    if (
      path.split("/").some((p) => !p || p === "." || p === "..") ||
      files.has(path)
    )
      throw new Error("Unsafe or duplicate path in release.");
    files.add(path);
  }
  for (const file of [
    "bin/cobalt",
    "lib/cobalt/node",
    "lib/cobalt/engine.mjs",
    "lib/cobalt/worker.mjs",
    "lib/cobalt/update.mjs",
    "lib/cobalt/isolated-vm.node",
  ]) {
    if (!files.has(file))
      throw new Error("Incomplete release. Missing " + file);
  }
}

export async function install(
  executable: string,
  version: string,
  bytes: Uint8Array,
  digest: string,
) {
  parseVersion(version);
  if ("sha256:" + createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error("Release checksum mismatch. Update cancelled.");
  const entry = entryPoint(executable);
  const parent = join(dirname(dirname(entry)), "lib", releases);
  await mkdir(parent, { recursive: true });
  const stage = await mkdtemp(join(parent, "v" + version + "-"));
  let active = false;
  try {
    const archive = join(stage, assetName);
    await writeFile(archive, bytes, { flag: "wx", mode: 0o600 });
    validateArchive(archive);
    execFileSync(
      "/usr/bin/tar",
      ["-xzf", archive, "--no-same-owner", "-C", stage],
      { env: { ...process.env, COPYFILE_DISABLE: "1" } },
    );
    await unlink(archive);
    const next = join(stage, "bin", "cobalt");
    const reported = execFileSync(next, ["--version"], {
      encoding: "utf8",
      timeout: 10000,
    });
    if (!reported.startsWith("cobalt " + version + " "))
      throw new Error("Release version mismatch.");
    execFileSync(
      join(stage, "lib/cobalt/node"),
      [
        "--no-node-snapshot",
        "--input-type=module",
        "-e",
        'import {createRequire} from "node:module"; createRequire(import.meta.url)("./isolated-vm.node"); await import("./engine.mjs")',
      ],
      { cwd: join(stage, "lib/cobalt"), timeout: 15000, stdio: "pipe" },
    );
    const link = join(stage, "activate");
    await symlink(relative(dirname(entry), next), link);
    if ((await realpath(entry)) !== executable)
      throw new Error(
        "Cobalt changed while updating. Run cobalt update again.",
      );
    await rename(link, entry);
    active = true;
  } finally {
    if (!active) await rm(stage, { recursive: true, force: true });
  }
}

async function get(url: string, ms: number) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(ms),
    headers: { "User-Agent": "cobalt-cli-updater" },
  });
  if (!response.ok)
    throw new Error(
      response.status === 404
        ? "No published release found for this Mac."
        : "GitHub returned HTTP " + response.status + ". Try again later.",
    );
  return response;
}

export async function update(
  current: string,
  executable: string,
  check: boolean,
) {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error("Updates currently support Apple silicon Macs.");
  const response = await get(
    "https://api.github.com/repos/" + repository + "/releases/latest",
    20000,
  );
  const release = (await response.json()) as {
    tag_name: string;
    draft: boolean;
    prerelease: boolean;
    assets: { name: string; digest: string; size: number }[];
  };
  if (release.draft || release.prerelease || !release.tag_name?.startsWith("v"))
    throw new Error("Expected a stable GitHub release.");
  const version = release.tag_name.slice(1);
  if (!newer(version, current)) {
    console.log("Cobalt " + current + " is up to date.");
    return;
  }
  const asset = release.assets.find((a) => a.name === assetName);
  if (
    !asset ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !(asset.size > 0 && asset.size < 256 * 1024 * 1024)
  )
    throw new Error("No verifiable Apple silicon release asset found.");
  if (check) {
    console.log(
      "Cobalt " +
        version +
        " is available. You have " +
        current +
        ". Run cobalt update to install.",
    );
    return;
  }
  console.error("Downloading Cobalt " + version + "…");
  const download = await get(
    "https://github.com/" +
      repository +
      "/releases/download/v" +
      version +
      "/" +
      assetName,
    180000,
  );
  const bytes = new Uint8Array(await download.arrayBuffer());
  if (bytes.length !== asset.size)
    throw new Error("Incomplete download. Update cancelled.");
  await install(executable, version, bytes, asset.digest);
  console.log("Updated Cobalt from " + current + " to " + version + ".");
}
