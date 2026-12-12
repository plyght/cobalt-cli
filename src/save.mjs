import { randomUUID } from "node:crypto";
import {
  link,
  lstat,
  mkdir,
  open,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";

const extensions = new Map([
  ["video/mp4", "mp4"],
  ["video/webm", "webm"],
  ["video/x-matroska", "mkv"],
  ["video/quicktime", "mov"],
  ["audio/mp4", "m4a"],
  ["audio/mpeg", "mp3"],
  ["audio/aac", "aac"],
  ["audio/webm", "webm"],
  ["audio/ogg", "ogg"],
  ["audio/opus", "opus"],
  ["audio/wav", "wav"],
  ["audio/flac", "flac"],
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
  ["image/heic", "heic"],
]);

const allowed = new Set([...extensions.values(), "jpeg", "m4v", "oga", "bin"]);

function dispositionName(header) {
  const encoded = /;\s*filename\*\s*=\s*utf-8'[^']*'([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
    }
  }
  const plain = /;\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(header);
  return plain?.[1] || plain?.[2];
}

function safeName(value, type, suffix) {
  const clean = (value || "")
    .normalize("NFC")
    .split(/[\\/]/)
    .at(-1)
    .replace(/[\p{Cc}\p{Bidi_Control}<>:"|?*]/gu, "")
    .replace(/^[.\s-]+|[.\s]+$/gu, "");
  const ext = extname(clean);
  const known = allowed.has(ext.slice(1).toLowerCase());
  const actualImage = type?.startsWith("image/") && extensions.get(type);
  const extension =
    actualImage || (known ? ext.slice(1) : extensions.get(type) || "bin");
  let stem = known ? clean.slice(0, -ext.length) : clean;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem)) stem = "_" + stem;
  let name = "";
  for (const char of stem) {
    if (Buffer.byteLength(name) + Buffer.byteLength(char) > 220) break;
    name += char;
  }
  return (name || "download") + suffix + "." + extension;
}

async function ifPresent(operation, path) {
  try {
    return await operation(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function destination(output, position, filename, headers, type) {
  const target = resolve(output || ".");
  const suffix = position == null ? "" : "-" + position;
  if (output?.endsWith("/")) await mkdir(target, { recursive: true });
  if (!output || (await ifPresent(stat, target))?.isDirectory()) {
    const name =
      filename || dispositionName(headers.get("content-disposition") || "");
    return join(target, safeName(name, type, filename ? "" : suffix));
  }
  const ext = extname(target);
  return target.slice(0, target.length - ext.length) + suffix + ext;
}

async function transfer(response, handle, options) {
  let length = response.headers.get("content-encoding")
    ? 0
    : Number(response.headers.get("content-length"));
  if (response.status === 206) {
    const range = /^bytes 0-(\d+)\/(\d+)$/i.exec(
      response.headers.get("content-range") || "",
    );
    if (!range || Number(range[1]) + 1 !== Number(range[2])) {
      throw new Error("Incomplete download");
    }
    length = Number(range[2]);
  }
  const progress =
    process.env.TERM !== "dumb" &&
    process.stderr.isTTY &&
    !options.quiet &&
    !options.json;
  let bytes = 0;
  let last = 0;
  try {
    await response.body.pipeTo(
      new WritableStream({
        async write(chunk) {
          await handle.writeFile(chunk);
          bytes += chunk.byteLength;
          if (progress && Date.now() - last >= 150) {
            last = Date.now();
            const percent = length
              ? " " + Math.floor((100 * bytes) / length) + "%"
              : "";
            process.stderr.write(
              "\r" + (bytes / 1048576).toFixed(1) + " MiB" + percent,
            );
          }
        },
      }),
      { signal: options.signal },
    );
  } finally {
    if (last) process.stderr.write("\r\x1b[2K");
  }
  if (!bytes) throw new Error("Empty download");
  if (length > 0 && bytes !== length) throw new Error("Incomplete download");
  return bytes;
}

export async function save(response, filename, options, position = undefined) {
  try {
    const type = response.headers
      .get("content-type")
      ?.split(";")[0]
      .trim()
      .toLowerCase();
    if (!response.ok)
      throw new Error("Download failed (HTTP " + response.status + ")");
    if (!response.body || type === "text/html" || type === "application/json") {
      throw new Error("Expected media in the download response");
    }
    options.signal?.throwIfAborted();
    const path = await destination(
      options.output,
      position,
      filename,
      response.headers,
      type,
    );
    const conflict = () =>
      new Error("File already exists: " + path + " (use --force to replace)");
    if (!options.force && (await ifPresent(lstat, path))) throw conflict();
    const temp = join(dirname(path), ".cobalt-" + randomUUID() + ".part");
    const handle = await open(temp, "wx", 0o600);
    let renamed = false;
    try {
      let bytes;
      try {
        bytes = await transfer(response, handle, options);
      } finally {
        await handle.close();
      }
      options.signal?.throwIfAborted();
      if (options.force) {
        await rename(temp, path);
        renamed = true;
      } else {
        try {
          await link(temp, path);
        } catch (error) {
          if (error.code === "EEXIST") throw conflict();
          throw error;
        }
      }
      return { path, bytes };
    } finally {
      if (!renamed) await unlink(temp);
    }
  } catch (error) {
    if (response.body && !response.body.locked)
      await response.body.cancel().catch(() => {});
    throw error;
  }
}
