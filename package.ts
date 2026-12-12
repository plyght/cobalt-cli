import { build, type Plugin } from "esbuild";
import {
  copyFile,
  mkdir,
  readFile,
  rm,
  rename,
  readdir,
  mkdtemp,
} from "node:fs/promises";
import { resolve } from "node:path";

const commit = "a636575b09de1fc55d9b8cd98cac88f5f2f16b42";
const digest =
  "e8c261b8c5a2c5da3bc79fdaa878b7c7633d035fad6554a0b07956a351b8c322";
const archive = ".work/source.tgz";
const source = ".work/upstream";
const dest = "zig-out/lib/cobalt";
const node = Bun.which("node");
if (!node) throw new Error("Building the CLI requires Node 22 or 24");
const abi = Bun.spawnSync([node, "-p", "process.versions.modules"])
  .stdout.toString()
  .trim();
const native = `node_modules/isolated-vm/prebuilds/${process.platform}-${process.arch}/isolated-vm.abi${abi}.node`;
if (!(await Bun.file(native).exists()))
  throw new Error(
    "No matching isolated-vm binary. Use Node 22 or 24 on Apple silicon.",
  );
await mkdir(".work", { recursive: true });
if (!(await Bun.file(archive).exists())) {
  const response = await fetch(
    `https://api.github.com/repos/imputnet/cobalt/tarball/${commit}`,
  );
  if (!response.ok)
    throw new Error(`Could not fetch Cobalt (HTTP ${response.status})`);
  await Bun.write(archive, response);
}
if (
  new Bun.CryptoHasher("sha256")
    .update(await Bun.file(archive).arrayBuffer())
    .digest("hex") !== digest
)
  throw new Error(
    "Cobalt archive checksum mismatch. Remove .work/source.tgz and check the pinned revision.",
  );
const dir = await mkdtemp(".work/extract.");
await Bun.$`tar -xzf ${archive} --strip-components 1 -C ${dir}`;
await rm(source, { recursive: true, force: true });
await rename(dir, source);
await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
await copyFile(node, dest + "/node");
await copyFile(native, dest + "/isolated-vm.node");
await copyFile(source + "/api/LICENSE", dest + "/COPYING");
const version = (await Bun.file(source + "/api/package.json").json()).version;
const adapter: Plugin = {
  name: "local-cobalt",
  setup(b) {
    b.onResolve(
      { filter: /^(@imput\/version-info|isolated-vm)$/ },
      ({ path }) => ({ path, namespace: "runtime" }),
    );
    b.onLoad({ filter: /.*/, namespace: "runtime" }, ({ path }) => ({
      contents:
        path === "isolated-vm"
          ? 'export default require("./isolated-vm.node").ivm'
          : `export const getVersion=async()=>${JSON.stringify(version)}`,
    }));
    b.onResolve({ filter: /isolated-vm\.node$/ }, () => ({
      path: "./isolated-vm.node",
      external: true,
    }));
    b.onLoad(
      { filter: /youtubei\.js\/dist\/src\/utils\/Constants\.js$/ },
      async ({ path }) => ({
        contents: (await readFile(path, "utf8")).replace(
          /'AIza[A-Za-z0-9_-]{35}'/g,
          "process.env.COBALT_YOUTUBE_KEY || ''",
        ),
      }),
    );
    b.onLoad({ filter: /\/api\/src\/.*\.js$/ }, async ({ path }) => {
      let contents = await readFile(path, "utf8");
      if (path.endsWith("/stream/internal.js"))
        contents = contents.replace(
          "if (req.status !== 200 || !size) {",
          "if (req.status !== 200 || !size) { res.status(req.status >= 400 ? req.status : 502);",
        );
      if (path.endsWith("/stream/ffmpeg.js"))
        contents = contents
          .replace('import ffmpeg from "ffmpeg-static";', "")
          .replace(
            "const render = async",
            "const render = (res, info, args) => res.render(args); const serverRender = async",
          )
          .replace("=== 'mp4a'", "=== 'm4a'")
          .replace("'0:a:0'", "'0:a:0?'");
      if (path.endsWith("/core/env.js"))
        contents = contents
          .replace('import { Constants } from "youtubei.js";', "")
          .replace(
            "Constants.SUPPORTED_CLIENTS",
            "(await import('youtubei.js')).Constants.SUPPORTED_CLIENTS",
          );
      if (path.endsWith("/processing/match.js"))
        contents = contents.replace(
          'import youtube from "./services/youtube.js";',
          'const youtube = async opts => (await import("./services/youtube.js")).default(opts);',
        );
      if (path.endsWith("/services/twitter.js"))
        contents = contents
          .replace(/"Bearer [^"]+"/, "process.env.COBALT_X_AUTH")
          .replace(
            "let guestToken = await getGuestToken(dispatcher);",
            "let tweet, media; if (process.env.COBALT_X_AUTH) { let guestToken = await getGuestToken(dispatcher);",
          )
          .replace(
            "let tweet = await requestTweet(dispatcher, id, guestToken);",
            "tweet = await requestTweet(dispatcher, id, guestToken);",
          )
          .replace(
            "let media;\n    try {\n        tweet = await tweet.json();",
            "try {\n        tweet = await tweet.json();",
          )
          .replace(
            "if (!media || 'error' in media) {\n        try {",
            "} if (!media || 'error' in media) {\n        try {",
          );
      if (path.endsWith("/services/vk.js"))
        contents = contents.replace(
          /const clientSecret = "[^"]+";/,
          "const clientSecret = process.env.COBALT_VK_SECRET;",
        );
      if (path.endsWith("/services/tumblr.js"))
        contents = contents.replace(
          /const API_KEY = '[^']+';/,
          "const API_KEY = process.env.COBALT_TUMBLR_KEY;",
        );
      for (const name of ["vimeo", "dailymotion"])
        if (path.endsWith("/services/" + name + ".js"))
          contents = contents.replace(
            /'Basic [^']+'/,
            "process.env.COBALT_" + name.toUpperCase() + "_AUTH",
          );
      return { contents };
    });
  },
};
await build({
  stdin: {
    contents: `
 export {default as ffmpeg} from "./stream/ffmpeg.js";
 export {default as match} from "./processing/match.js";
 export {normalizeRequest} from "./processing/request.js";
 export {extract} from "./processing/url.js";
 export {createStream,getInternalTunnel,getInternalTunnelFromURL,verifyStream} from "./stream/manage.js";
 export {internalStream} from "./stream/internal.js";
 export {getHeaders} from "./stream/shared.js";

 export {env,setTunnelPort} from "./config.js";
 `,
    resolveDir: resolve(source + "/api/src"),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  outdir: dest,
  entryNames: "engine",
  outExtension: { ".js": ".mjs" },
  splitting: true,
  chunkNames: "core-[hash]",
  minify: true,
  banner: {
    js: 'import {createRequire as _createRequire} from "node:module";const require=_createRequire(import.meta.url);',
  },
  external: ["redis", "freebind"],
  plugins: [adapter],
});
await build({
  entryPoints: ["src/worker.ts", "src/update.ts"],
  outdir: dest,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  external: ["./engine.mjs"],
});

for (const file of await readdir(dest)) {
  if (!file.endsWith(".mjs")) continue;
  const contents = await readFile(dest + "/" + file, "utf8");
  if (
    /(Bearer |Basic )[A-Za-z0-9]{25,}|AIza[A-Za-z0-9_-]{35}|api\.cobalt\.tools/.test(
      contents,
    )
  )
    throw new Error("Unexpected credential or hosted endpoint in " + file);
}
