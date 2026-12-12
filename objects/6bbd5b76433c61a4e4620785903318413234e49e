import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";

import { existsSync } from "node:fs";
import { join } from "node:path";

export function selectItems(body, index?: number) {
  const items = body.status === "picker" ? body.picker : [body];
  if (!items?.length)
    throw new Error("No downloadable media found in this post.");
  if (index && index > items.length)
    throw new Error(
      `This link has ${items.length} item${items.length === 1 ? "" : "s"}. Choose --index 1${items.length > 1 ? " to " + items.length : ""}.`,
    );
  return index ? [items[index - 1]] : items;
}

export async function makeBridge(engine) {
  let failure: number | undefined;
  const server = createServer((req, res) => {
    const url = URL.parse(req.url, "http://127.0.0.1");
    if (!url) {
      res.writeHead(400).end();
      return;
    }
    const data = engine.getInternalTunnel(url.searchParams.get("id"));
    if (
      req.method !== "GET" ||
      !/^\/itunnel(?:\.[a-z0-9]+)?$/.test(url.pathname) ||
      !data
    ) {
      res.writeHead(404).end();
      return;
    }
    const headers = new Map(data.headers);
    for (const name of ["range", "accept", "user-agent"])
      if (req.headers[name]) headers.set(name, req.headers[name]);
    const target = Object.assign(res, {
      status(code: number) {
        if (code >= 400) failure = code;
        res.statusCode = code;
        return res;
      },
      send(text: string) {
        res.statusCode = 200;
        for (const name of [
          "content-length",
          "content-range",
          "content-encoding",
        ])
          res.removeHeader(name);
        res.setHeader("content-type", "application/vnd.apple.mpegurl");
        const playlist = text.replace(
          /http:\/\/127\.0\.0\.1:(\d+)\/itunnel\?id=([\w-]+)/g,
          (link, port, id) => {
            const stream = engine.getInternalTunnel(id);
            if (!stream || Number(port) !== engine.env.tunnelPort) return link;
            const path = new URL(stream.url).pathname;
            const ext =
              path.match(/\.(ts|aac|mp4|m4s|m3u8|vtt|mp3|m4a|webvtt)$/i)?.[1] ||
              "ts";
            return link.replace("/itunnel?", "/itunnel." + ext + "?");
          },
        );
        res.end(playlist);
      },
    });
    const stream = {
      ...data,
      headers,
      get url() {
        return data.url;
      },
      set url(value: string) {
        data.url = value;
      },
    };
    engine.internalStream(stream, target).catch(() => res.destroy());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (typeof addr !== "object" || !addr)
    throw new Error("Could not start the local media stream.");
  engine.setTunnelPort(addr.port);
  return {
    url(value: string) {
      const url = new URL(value);
      if (
        url.hostname !== "127.0.0.1" ||
        url.pathname !== "/itunnel" ||
        !engine.getInternalTunnelFromURL(url)
      )
        throw new Error("Invalid internal stream.");
      url.port = String(addr.port);
      return url.href;
    },
    get failure() {
      return failure;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

function convert(
  args: string[],
  signal: AbortSignal,
  bridge: Awaited<ReturnType<typeof makeBridge>>,
) {
  const local = join(import.meta.dirname, "ffmpeg");
  const program = existsSync(local) ? local : "ffmpeg";
  signal.throwIfAborted();
  const command = args.flatMap((value) =>
    value === "-i"
      ? [
          "-protocol_whitelist",
          "tcp,http,crypto",
          "-rw_timeout",
          "30000000",
          "-i",
        ]
      : [value === "pipe:3" ? "pipe:1" : value],
  );
  const child = spawn(
    program,
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-xerror",
      "-filter_threads",
      "2",
      "-filter_complex_threads",
      "2",
      ...command,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let failure = "";
  child.stderr.on("data", (data) => {
    failure = (failure + data.toString()).slice(-2048);
  });
  const finished = new Promise<number>((done) => {
    child.once("error", (err) => {
      failure = err.message;
      done(-1);
    });
    child.once("close", (code) => done(code ?? 1));
  });
  const kill = () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
  };
  signal.addEventListener("abort", kill, { once: true });
  const chunks = child.stdout[Symbol.asyncIterator]();
  async function dispose() {
    signal.removeEventListener("abort", kill);
    kill();
    await finished;
  }
  return new Response(
    new ReadableStream({
      async pull(controller) {
        const { value, done } = await chunks.next();
        if (!done) {
          controller.enqueue(value);
          return;
        }
        const code = await finished;
        if (code === -1)
          throw new Error(
            "Cannot start FFmpeg. Install ffmpeg and make sure it is on PATH.",
          );
        if (code !== 0 && bridge.failure)
          throw new Error(
            "The source refused the media stream (HTTP " +
              bridge.failure +
              "). Try a different quality or another public link.",
          );
        if (code !== 0)
          throw new Error(
            "FFmpeg failed. " +
              failure
                .trim()
                .split("\n")
                .at(-1)
                .replace(/https?:\/\/\S+/g, "[media URL]"),
          );
        controller.close();
        signal.removeEventListener("abort", kill);
      },
      cancel: dispose,
    }),
  );
}

export async function openItem(engine, item, bridge, signal) {
  const uri = new URL(item.url);
  if (
    uri.origin !== engine.env.apiURL.slice(0, -1) ||
    uri.pathname !== "/tunnel"
  ) {
    if (!["http:", "https:"].includes(uri.protocol))
      throw new Error("Invalid media URL.");
    return { response: await fetch(uri, { signal }), filename: item.filename };
  }
  const info = await engine.verifyStream(
    ...["id", "sig", "exp", "sec", "iv"].map((k) => uri.searchParams.get(k)),
  );
  if (!info?.service)
    throw new Error("This stream expired. Run the command again.");
  const filename = info.filename || item.filename;
  if (info.type === "proxy") {
    const src = engine.getInternalTunnelFromURL(info.urls);
    if (!src) throw new Error("The media stream is unavailable.");
    if (!["youtube", "vk"].includes(src.service) && !src.isHLS) {
      if (!/^https?:$/i.test(new URL(src.url).protocol))
        throw new Error("Unsupported media protocol.");
      const headers = {
        ...engine.getHeaders(src.service),
        ...Object.fromEntries(src.headers || []),
      };
      return { filename, response: await fetch(src.url, { headers, signal }) };
    }
    return {
      filename,
      response: await fetch((await bridge()).url(info.urls), { signal }),
    };
  }
  const local = await bridge();
  info.urls = Array.isArray(info.urls)
    ? info.urls.map(local.url)
    : local.url(info.urls);
  if (info.subtitles) info.subtitles = local.url(info.subtitles);
  let args: string[];
  const render =
    info.type === "audio"
      ? engine.ffmpeg.convertAudio
      : info.type === "gif"
        ? engine.ffmpeg.convertGif
        : engine.ffmpeg.remux;
  await render(info, {
    render(values: string[]) {
      args = values;
    },
  });
  if (!args) throw new Error("Cobalt could not prepare this format.");
  return { filename, response: convert(args, signal, local) };
}
