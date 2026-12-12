import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { save } from "./save.mjs";

let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cobalt-test-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test("streams a complete file and strips traversal and bidi controls", async () => {
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 2));
        controller.enqueue(Uint8Array.of(3, 4, 5));
        controller.close();
      },
    }),
    { headers: { "Content-Length": "5" } },
  );
  const result = await save(response, "../..\\.clip\u202e.mp4", {
    output: dir,
    quiet: true,
  });
  expect(result).toEqual({ path: join(dir, "clip.mp4"), bytes: 5 });
  expect([...(await readFile(result.path))]).toEqual([1, 2, 3, 4, 5]);
  expect(await readdir(dir)).toEqual(["clip.mp4"]);
});

test("uses safe disposition and MIME fallbacks in a new directory", async () => {
  const response = new Response("data", {
    headers: {
      "Content-Disposition":
        "attachment; filename=foo; filename*=UTF-8''..%2Fcaf%C3%A9",
      "Content-Type": "audio/mpeg; charset=binary",
    },
  });
  const output = join(dir, "nested", "music") + "/";
  const result = await save(response, null, { output });
  expect(result.path).toBe(join(output, "café.mp3"));
  const image = new Response("photo", {
    headers: { "Content-Type": "image/jpeg" },
  });
  expect((await save(image, null, { output }, 2)).path).toBe(
    join(output, "download-2.jpg"),
  );
});

test("suffixes a user filename and leaves the extension intact", async () => {
  const output = join(dir, "post.photo.png");
  const { path } = await save(
    new Response("image"),
    "source.png",
    { output },
    3,
  );
  expect(path).toBe(join(dir, "post.photo-3.png"));
});

test("refuses existing files and only replaces on success", async () => {
  const output = join(dir, "track.mp3");
  await writeFile(output, "old");
  await expect(save(new Response("new"), null, { output })).rejects.toThrow(
    "already exists",
  );
  const truncated = new Response("partial", {
    headers: { "Content-Length": "1000" },
  });
  await expect(save(truncated, null, { output, force: true })).rejects.toThrow(
    "Incomplete",
  );
  expect(await readFile(output, "utf8")).toBe("old");
  await save(new Response("new"), null, { output, force: true });
  expect(await readFile(output, "utf8")).toBe("new");
  expect(await readdir(dir)).toEqual(["track.mp3"]);
});

test("racing writers never clobber each other", async () => {
  const output = join(dir, "shared.jpg");
  const writes = await Promise.allSettled(
    ["a", "b"].map((data) => save(new Response(data), null, { output })),
  );
  expect(writes.filter((write) => write.status === "fulfilled")).toHaveLength(
    1,
  );
  expect(await readdir(dir)).toEqual(["shared.jpg"]);
});

test("rejects empty, invalid and failed responses", async () => {
  for (const response of [
    new Response(""),
    new Response("failure", { status: 503 }),
    Response.json({ error: true }),
  ]) {
    await expect(save(response, null, { output: dir })).rejects.toThrow();
  }
  expect(await readdir(dir)).toHaveLength(0);
});

test("abort cancels a stalled response and removes the partial file", async () => {
  const abort = new AbortController();
  let canceled = false;
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(4096));
      },
      pull() {
        setTimeout(() => abort.abort(), 10);
      },
      cancel() {
        canceled = true;
      },
    }),
  );
  await expect(
    save(response, "stalled.mp4", { output: dir, signal: abort.signal }),
  ).rejects.toThrow();
  expect(canceled).toBe(true);
  expect(await readdir(dir)).toHaveLength(0);
});

test("accepts only full byte ranges", async () => {
  const ranged = (range) =>
    new Response("123", {
      status: 206,
      headers: { "Content-Range": range, "Content-Length": "3" },
    });
  const output = join(dir, "clip.mp4");
  await expect(save(ranged("bytes 0-2/100"), null, { output })).rejects.toThrow(
    "Incomplete",
  );
  await expect(save(ranged("bytes 0-2/3"), null, { output })).resolves.toEqual({
    path: output,
    bytes: 3,
  });
});

test("uses the returned image format when the suggested extension differs", async () => {
  const image = new Response("image", {
    headers: { "Content-Type": "image/webp" },
  });
  expect((await save(image, "slide.jpg", { output: dir })).path).toBe(
    join(dir, "slide.webp"),
  );
});
