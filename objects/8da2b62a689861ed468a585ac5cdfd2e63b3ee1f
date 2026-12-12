import { save } from "./save.mjs";
import { makeBridge, openItem, selectItems } from "./media.ts";
import { writeSync } from "node:fs";

const options = JSON.parse(process.argv[2]);
const stop = new AbortController();
const signal = stop.signal;
const tty =
  process.env.TERM !== "dumb" &&
  process.stderr.isTTY &&
  !options.quiet &&
  !options.json;
let exit = 0;
let bridge: Awaited<ReturnType<typeof makeBridge>>;
const now = () => Math.round(process.uptime() * 1000);
const timing = (label: string) => {
  if (options.timing) console.error(`cobalt: ${label} at ${now()} ms`);
};
const status = (text = "") => {
  if (tty) process.stderr.write("\r\x1b[2K" + text);
};
for (const [name, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
] as const)
  process.once(name, () => {
    exit = code;
    stop.abort(new Error("Download cancelled."));
  });

const deadline = setTimeout(
  () =>
    stop.abort(
      new Error("The site did not respond in 45 seconds. Try again later."),
    ),
  45000,
);
const credentials = {
  vk: "COBALT_VK_SECRET",
  vimeo: "COBALT_VIMEO_AUTH",
  dailymotion: "COBALT_DAILYMOTION_AUTH",
  tumblr: "COBALT_TUMBLR_KEY",
};
async function run() {
  console.log = (...args) => {
    if (!options.quiet) console.error(...args);
  };
  for (const key of Object.keys(process.env)) {
    if (
      /^(API_|FREEBIND_|JWT_|TURNSTILE_|YOUTUBE_|CUSTOM_INNERTUBE|FORCE_LOCAL_PROCESSING|COOKIE_PATH|DISABLED_SERVICES|PROCESSING_PRIORITY|ENABLE_DEPRECATED_YOUTUBE_HLS|TUNNEL_LIFESPAN|DURATION_LIMIT)/.test(
        key,
      )
    )
      delete process.env[key];
  }
  process.env.API_URL = "http://127.0.0.1/";
  process.env.TUNNEL_LIFESPAN = "86400";
  const moduleName = "./engine.mjs";
  const engine = await import(moduleName);
  const req = await engine.normalizeRequest({
    ...options.request,
    alwaysProxy: true,
  });
  if (!req.success)
    throw new Error("Invalid URL or options. Try 'cobalt --help'.");
  const parsed = engine.extract(req.data.url);
  if (!parsed?.host)
    throw new Error("Unsupported link. Paste a full public post or video URL.");
  if (
    parsed.host === "youtube" &&
    (req.data.videoQuality === "max" || Number(req.data.videoQuality) > 1080)
  )
    req.data.youtubeVideoCodec = "vp9";
  const key = credentials[parsed.host];
  if (key && !process.env[key])
    throw new Error(
      `${parsed.host} needs ${key} in the environment. No credentials are bundled.`,
    );
  timing("extractor ready");
  status("Reading " + parsed.host + "…");
  signal.throwIfAborted();
  const aborted = new Promise<never>((_, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    }),
  );
  const resolveMedia = () =>
    Promise.race([
      engine.match({ ...parsed, params: req.data, authType: "none" }),
      aborted,
    ]);
  let { body } = await resolveMedia();
  if (
    body.error?.code === "error.api.youtube.no_matching_format" &&
    req.data.youtubeVideoCodec === "vp9"
  ) {
    req.data.youtubeVideoCodec = "h264";
    ({ body } = await resolveMedia());
  }
  if (body.status === "error") {
    const code = body.error.code;
    const hint = code.endsWith("no_matching_format")
      ? "Try another quality or --audio."
      : code.endsWith("fetch.rate")
        ? "The site is rate limiting requests. Try again later."
        : "Check that the post is public and still available.";
    throw new Error(
      `Could not read this ${parsed.host} link (${code}). ${hint}`,
    );
  }
  const items = selectItems(body, options.index);
  timing("media located");
  const files = [];
  for (const [i, item] of items.entries()) {
    signal.throwIfAborted();
    status(`Downloading ${i + 1} of ${items.length}…`);
    const { response, filename } = await openItem(
      engine,
      item,
      async () => (bridge ??= await makeBridge(engine)),
      signal,
    );
    clearTimeout(deadline);
    status();
    const file = await save(
      response,
      filename,
      { ...options, signal },
      items.length > 1 ? i + 1 : undefined,
    );
    files.push(file);
    if (!options.json) writeSync(1, file.path + "\n");
  }
  if (options.json)
    writeSync(1, JSON.stringify({ service: parsed.host, files }) + "\n");
  timing("complete");
}
try {
  await run();
} catch (err) {
  status();
  exit ||= 1;
  console.error(
    "cobalt: " + (signal.reason?.message || err?.message || "Download failed."),
  );
} finally {
  clearTimeout(deadline);
  bridge?.close();
}
process.exit(exit);
