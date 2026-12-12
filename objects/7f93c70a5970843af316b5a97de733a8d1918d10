import { copyFile, cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

if (process.platform !== "darwin" || process.arch !== "arm64")
  throw new Error("Releases require a native Apple silicon build.");
const manifest = await Bun.file("package.json").json();
const asset = "cobalt-macos-arm64.tar.gz";
const out = resolve(".work/release");
const dir = await mkdtemp(join(tmpdir(), "cobalt-release-"));
const runtime = join(dir, "lib/cobalt");
const licenses = join(runtime, "licenses");

async function notice(name: string, url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok)
    throw new Error(
      `Failed to fetch ${name} license (HTTP ${response.status})`,
    );
  await Bun.write(join(licenses, name), response);
}

try {
  await mkdir(join(dir, "bin"));
  await copyFile("zig-out/bin/cobalt", join(dir, "bin/cobalt"));
  await cp("zig-out/lib/cobalt", runtime, { recursive: true });
  await mkdir(licenses);
  const cli = (await Bun.$`${dir}/bin/cobalt --version`.text()).trim();
  if (!cli.startsWith("cobalt " + manifest.version + " "))
    throw new Error("Build version differs from package.json.");
  const node = (await Bun.$`${runtime}/node --version`.text()).trim();
  await Promise.all([
    notice(
      "node-" + node,
      `https://raw.githubusercontent.com/nodejs/node/${node}/LICENSE`,
    ),
    copyFile(".work/upstream/api/README.md", join(licenses, "cobalt-api.md")),
    copyFile(".work/upstream/api/LICENSE", join(licenses, "LICENSE")),
  ]);
  const packages = new Set(Object.keys(manifest.dependencies));
  for (const name of packages) {
    const root = join("node_modules", name);
    const { dependencies, version } = await Bun.file(
      join(root, "package.json"),
    ).json();
    for (const child of Object.keys(dependencies ?? {})) packages.add(child);
    const basename = name.replace("/", "-") + "-" + version;
    if (name === "@bufbuild/protobuf") {
      await notice(
        basename,
        `https://raw.githubusercontent.com/bufbuild/protobuf-es/v${version}/LICENSE`,
      );
      await copyFile(
        join(root, "dist/esm/wire/varint.js"),
        join(licenses, basename + "-varint.txt"),
      );
      continue;
    }
    const file = (await readdir(root)).find((f) =>
      /^license(?:$|[.-])/i.test(f),
    );
    if (!file) throw new Error("Missing license for " + name);
    await copyFile(join(root, file), join(licenses, basename));
  }
  await mkdir(out, { recursive: true });
  const archive = join(out, asset);
  await Bun.$`COPYFILE_DISABLE=1 tar --no-xattrs -czf ${archive} -C ${dir} bin lib`;
  const checksum = await Bun.$`shasum -a 256 ${asset}`.cwd(out).text();
  await Bun.write(archive + ".sha256", checksum);
  console.log(checksum.trim());
} finally {
  await rm(dir, { recursive: true, force: true });
}
