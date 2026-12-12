import { expect, test } from "bun:test";
import { join } from "node:path";
import { makeBridge, openItem } from "./media.ts";

test("Cobalt passes a generated audio stream to FFmpeg over a temporary private port", async () => {
  const modulePath = join(import.meta.dir, "../zig-out/lib/cobalt/engine.mjs");
  const engine = await import(modulePath);
  engine.env.apiURL = "http://127.0.0.1/";
  const generated = Bun.spawnSync([
    "ffmpeg",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.15",
    "-f",
    "flac",
    "pipe:1",
  ]);
  expect(generated.exitCode).toBe(0);
  const source = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      return new Response(Uint8Array.from(generated.stdout), {
        headers: { "Content-Type": "audio/flac" },
      });
    },
  });
  const bridge = await makeBridge(engine);
  const port = engine.env.tunnelPort;
  const unknown = "http://127.0.0.1:" + port + "/itunnel?id=missing";
  try {
    expect((await fetch(unknown)).status).toBe(404);
    const url = engine.createStream({
      url: source.url.href,
      service: "streamable",
      type: "audio",
      audioFormat: "mp3",
      audioBitrate: "128",
      filename: "tone.mp3",
    });
    const { response, filename } = await openItem(
      engine,
      { url },
      async () => bridge,
      AbortSignal.timeout(5000),
    );
    expect(filename).toBe("tone.mp3");
    const audio = Buffer.from(await response.arrayBuffer());
    expect(audio.length).toBeGreaterThan(1000);
    expect(audio.subarray(0, 3).toString()).toBe("ID3");
  } finally {
    bridge.close();
    await source.stop(true);
  }
  await expect(fetch(unknown)).rejects.toThrow();
}, 10000);

test("stream retries use each refreshed URL and read the successful one", async () => {
  const engine = await import(
    join(import.meta.dir, "../zig-out/lib/cobalt/engine.mjs")
  );
  engine.env.apiURL = "http://127.0.0.1/";
  const paths = Array.from({ length: 3 }, () => "/" + crypto.randomUUID());
  const requests: string[] = [];
  const source = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      requests.push(req.method + " " + path);
      if (path !== paths[2]) return new Response(null, { status: 403 });
      return new Response("data", { headers: { "Content-Length": "4" } });
    },
  });
  const bridge = await makeBridge(engine);
  try {
    const url = engine.createStream({
      url: new URL(paths[0], source.url).href,
      service: "youtube",
      type: "proxy",
      filename: "clip.mp4",
    });
    const query = new URL(url).searchParams;
    const info = await engine.verifyStream(
      ...["id", "sig", "exp", "sec", "iv"].map((k) => query.get(k)),
    );
    const tunnel = engine.getInternalTunnelFromURL(info.urls);
    let next = 1;
    tunnel.transplant = async () => {
      tunnel.url = new URL(paths[next++], source.url).href;
    };
    const response = await fetch(bridge.url(info.urls), {
      signal: AbortSignal.timeout(3000),
    });
    const body = await response.text();
    expect(requests).toEqual([
      ...paths.map((path) => "HEAD " + path),
      "GET " + paths[2],
    ]);
    expect(response.status).toBe(200);
    expect(body).toBe("data");
  } finally {
    bridge.close();
    await source.stop(true);
  }
});
