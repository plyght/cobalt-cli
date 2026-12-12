const std = @import("std");

const Text = []const u8;
const cli_version = @import("build_options").version;
const version = "cobalt " ++ cli_version ++ " (Cobalt 11.7.1)\n";
const usage =
    \\Save a public video, audio track, or gallery to the current directory.
    \\Usage: cobalt [options] URL
    \\       cobalt update [--check]
    \\
    \\  cobalt 'https://streamable.com/p9cln4'
    \\  cobalt --audio -o clip.mp3 'https://streamable.com/p9cln4'
    \\
;
const help = usage ++
    \\  cobalt -Q max -o ~/Downloads/ 'https://youtu.be/jNQXAC9IVRw'
    \\
    \\Updates
    \\  cobalt update          Install the latest stable GitHub release
    \\  cobalt update --check  Check for a newer version without installing it
    \\
    \\Options
    \\  -o, --output PATH    Save to a file or folder. End with / for a new folder.
    \\  -Q, --quality SIZE   Request max, 8k, 4k, 4320, 2160, 1440, 1080 (default),
    \\                       720, 480, 360, 240, or 144
    \\  -a, --audio          Save audio only (MP3 by default)
    \\      --format FORMAT  Save audio as best, mp3, opus, ogg, or wav
    \\      --mute           Save video without audio
    \\      --index N        Save one item from a gallery, starting at 1
    \\      --all            Save every gallery item (default)
    \\  -f, --force          Replace existing output files
    \\      --json           Print saved file details as JSON
    \\  -q, --quiet          Suppress progress
    \\      --timing         Show elapsed times on stderr
    \\  -h, --help           Show this help
    \\  -V, --version        Show CLI and Cobalt versions
    \\
    \\FFmpeg is needed for merging and conversion. Vimeo, Dailymotion, Tumblr,
    \\and VK need separate credentials. Run with a link for the variable name.
    \\Supported sites and limits: https://github.com/imputnet/cobalt/tree/main/api
    \\
;

const update_help =
    \\Usage: cobalt update [--check]
    \\
    \\Install the latest stable release from github.com/plyght/cobalt-cli.
    \\  --check     Check for a newer version without installing it
    \\  -h, --help  Show this help
    \\
;

const Options = struct {
    request: struct {
        url: Text = "",
        downloadMode: ?enum { audio, mute } = null,
        audioFormat: ?enum { best, mp3, opus, ogg, wav } = null,
        videoQuality: ?Text = null,
    } = .{},
    output: ?Text = null,
    json: bool = false,
    all: bool = false,
    index: ?u32 = null,
    force: bool = false,
    quiet: bool = false,
    timing: bool = false,

    fn encode(self: Options, allocator: std.mem.Allocator) ![]u8 {
        return std.json.Stringify.valueAlloc(allocator, self, .{ .emit_null_optional_fields = false });
    }
};

const Action = union(enum) {
    print: Text,
    invalid: Text,
    unknown: Text,
    download: Options,
    update: enum { install, check },
};

fn eq(a: Text, b: Text) bool {
    return std.mem.eql(u8, a, b);
}

fn suggest(name: Text) ?Text {
    if (name.len < 4) return null;
    for ([_]Text{ "--help", "--version", "--output", "--audio", "--format", "--quality", "--mute", "--index", "--all", "--force", "--json", "--quiet", "--timing" }) |flag| {
        const i = std.mem.findDiff(u8, name, flag) orelse return null;
        const a = name[i..];
        const b = flag[i..];
        if (a.len == b.len + 1 and eq(a[1..], b)) return flag;
        if (b.len == a.len + 1 and eq(a, b[1..])) return flag;
        if (a.len != b.len) continue;
        if (eq(a[1..], b[1..])) return flag;
        if (a.len > 1 and a[0] == b[1] and a[1] == b[0] and eq(a[2..], b[2..])) return flag;
    }
    return null;
}

fn quality(value: Text) ?Text {
    if (std.ascii.eqlIgnoreCase(value, "4k")) return "2160";
    if (std.ascii.eqlIgnoreCase(value, "8k")) return "4320";
    if (eq(value, "max")) return value;
    const size = if (std.mem.endsWith(u8, value, "p")) value[0 .. value.len - 1] else value;
    for ([_]Text{ "4320", "2160", "1440", "1080", "720", "480", "360", "240", "144" }) |valid| {
        if (eq(valid, size)) return size;
    }
    return null;
}

fn validUrl(value: Text) bool {
    for (value) |byte| if (byte <= ' ' or byte == 127) return false;
    const uri = std.Uri.parse(value) catch return false;
    return (std.ascii.eqlIgnoreCase(uri.scheme, "https") or std.ascii.eqlIgnoreCase(uri.scheme, "http")) and
        uri.host != null and !uri.host.?.isEmpty() and uri.user == null and uri.password == null;
}

fn parse(args: []const Text) Action {
    const updating = args.len > 0 and eq(args[0], "update");
    for (args) |arg| {
        if (eq(arg, "--")) break;
        if (eq(arg, "-h") or eq(arg, "--help")) return .{ .print = if (updating) update_help else help };
    }
    if (updating) {
        if (args.len == 1) return .{ .update = .install };
        if (args.len == 2 and eq(args[1], "--check")) return .{ .update = .check };
        return .{ .invalid = "use 'cobalt update' or 'cobalt update --check'" };
    }
    if (args.len == 1 and eq(args[0], "help")) return .{ .print = help };
    var options: Options = .{};
    var audio = false;
    var mute = false;
    var positional = false;
    var i: usize = 0;
    while (i < args.len) : (i += 1) {
        const arg = args[i];
        if (!std.unicode.utf8ValidateSlice(arg)) return .{ .invalid = "arguments must be valid UTF-8" };
        if (positional or !std.mem.startsWith(u8, arg, "-")) {
            if (options.request.url.len != 0) return .{ .invalid = "provide one URL per command" };
            if (!validUrl(arg)) {
                if (i > 0 and eq(args[i - 1], "-q") and quality(arg) != null) return .{ .invalid = "-q means quiet. Use -Q or --quality for video quality" };
                return .{ .invalid = "use a full HTTP or HTTPS URL in quotes" };
            }
            options.request.url = arg;
        } else if (eq(arg, "--")) {
            positional = true;
        } else if (eq(arg, "-V") or eq(arg, "--version")) {
            return .{ .print = version };
        } else if (eq(arg, "-a") or eq(arg, "--audio")) {
            audio = true;
        } else if (eq(arg, "--mute")) {
            mute = true;
        } else if (eq(arg, "--all")) {
            options.all = true;
        } else if (eq(arg, "-f") or eq(arg, "--force")) {
            options.force = true;
        } else if (eq(arg, "--json")) {
            options.json = true;
        } else if (eq(arg, "-q") or eq(arg, "--quiet")) {
            options.quiet = true;
        } else if (eq(arg, "--timing")) {
            options.timing = true;
        } else {
            const split = std.mem.findScalar(u8, arg, '=') orelse arg.len;
            const name = arg[0..split];
            const output = eq(name, "-o") or eq(name, "--output");
            const video = eq(name, "-Q") or eq(name, "--quality");
            const format = eq(name, "--format");
            if (!output and !video and !format and !eq(name, "--index")) return .{ .unknown = name };
            const missing: Action = .{ .invalid = if (output)
                "specify a path after --output"
            else if (video)
                "specify a size after --quality, such as 720 or 4k"
            else if (format)
                "specify an audio format after --format, such as mp3"
            else
                "specify a number after --index, starting at 1" };
            const value = if (split < arg.len) arg[split + 1 ..] else value: {
                i += 1;
                if (i == args.len or std.mem.startsWith(u8, args[i], "-")) return missing;
                break :value args[i];
            };
            if (value.len == 0) return missing;
            if (!std.unicode.utf8ValidateSlice(value)) return .{ .invalid = "arguments must be valid UTF-8" };
            if (output) {
                options.output = value;
            } else if (video) {
                options.request.videoQuality = quality(value) orelse return .{ .invalid = "unsupported video quality. Use a size such as 1080, 4k or max" };
            } else if (format) {
                audio = true;
                options.request.audioFormat = std.meta.stringToEnum(@TypeOf(options.request.audioFormat.?), value) orelse
                    return .{ .invalid = "expected --format best, mp3, opus, ogg, or wav" };
            } else {
                const bad_index: Action = .{ .invalid = "--index must be a positive integer" };
                for (value) |byte| if (!std.ascii.isDigit(byte)) return bad_index;
                options.index = std.fmt.parseInt(u32, value, 10) catch return bad_index;
                if (options.index == 0) return bad_index;
            }
        }
    }
    if (options.request.url.len == 0) return .{ .invalid = "missing URL" };
    if (audio and mute) return .{ .invalid = "--mute conflicts with --audio and --format" };
    if (audio and options.request.videoQuality != null) return .{ .invalid = "--quality is for video downloads" };
    if (options.all and options.index != null) return .{ .invalid = "choose either --all or --index" };
    if (audio) options.request.downloadMode = .audio;
    if (mute) options.request.downloadMode = .mute;
    options.all = options.index == null;
    return .{ .download = options };
}

fn needsIsolate(url: Text) bool {
    const start = (std.mem.find(u8, url, "://") orelse return true) + 3;
    const rest = url[start..];
    const host = rest[0 .. std.mem.findAny(u8, rest, "/?#") orelse rest.len];
    for (host) |byte| if (byte == '%' or byte >= 128) return true;
    return std.ascii.findIgnoreCase(host, "youtu") != null;
}

pub fn main(init: std.process.Init) !u8 {
    const arena = init.arena.allocator();
    const args = try init.minimal.args.toSlice(arena);
    if (args.len <= 1) {
        try std.Io.File.stderr().writeStreamingAll(init.io, usage ++ "\nRun 'cobalt --help' for all options.\n");
        return 2;
    }
    const action = parse(args[1..]);
    switch (action) {
        .print => |message| {
            try std.Io.File.stdout().writeStreamingAll(init.io, message);
            return 0;
        },
        .invalid => |message| {
            std.debug.print("cobalt: {s}. Try 'cobalt --help'.\n", .{message});
            return 2;
        },
        .unknown => |name| {
            std.debug.print("cobalt: unknown option '{f}'. ", .{std.zig.fmtString(name)});
            if (suggest(name)) |flag| {
                std.debug.print("Did you mean '{s}'?\n", .{flag});
            } else {
                std.debug.print("Try 'cobalt --help'.\n", .{});
            }
            return 2;
        },
        .download, .update => {},
    }

    const executable = try std.process.executablePathAlloc(init.io, arena);
    const bin = std.fs.path.dirname(executable).?;
    const node = try std.fs.path.resolveAlloc(arena, &.{ bin, "../lib/cobalt/node" });
    const script = if (action == .update) "../lib/cobalt/update.mjs" else "../lib/cobalt/worker.mjs";
    const worker = try std.fs.path.resolveAlloc(arena, &.{ bin, script });
    std.Io.Dir.accessAbsolute(init.io, worker, .{}) catch {
        std.debug.print("cobalt: missing worker at {s}. Reinstall the complete bundle.\n", .{worker});
        return 1;
    };
    _ = init.environ_map.swapRemove("NODE_OPTIONS");
    _ = init.environ_map.swapRemove("NODE_PATH");
    const argv: []const Text = switch (action) {
        .update => |mode| if (mode == .check)
            &.{ node, worker, cli_version, executable, "--check" }
        else
            &.{ node, worker, cli_version, executable },
        .download => |options| if (needsIsolate(options.request.url))
            &.{ node, "--no-node-snapshot", worker, try options.encode(arena) }
        else
            &.{ node, worker, try options.encode(arena) },
        else => unreachable,
    };
    const err = std.process.replace(init.io, .{
        .argv = argv,
        .environ_map = init.environ_map,
    });
    std.debug.print("cobalt: cannot start {s} ({t}). Reinstall the complete bundle.\n", .{ node, err });
    return 1;
}

test "help and version run without a worker" {
    try std.testing.expectEqualStrings(help, parse(&.{"-h"}).print);
    try std.testing.expectEqualStrings(help, parse(&.{ "--bogus", "--help" }).print);
    try std.testing.expectEqualStrings(version, parse(&.{"--version"}).print);
}

test "update accepts only install, check, or help" {
    try std.testing.expect(parse(&.{"update"}).update == .install);
    try std.testing.expect(parse(&.{ "update", "--check" }).update == .check);
    try std.testing.expectEqualStrings(update_help, parse(&.{ "update", "-h" }).print);
    try std.testing.expectEqualStrings(update_help, parse(&.{ "update", "--check", "--help" }).print);
    try std.testing.expect(parse(&.{ "update", "--force" }) == .invalid);
    try std.testing.expect(parse(&.{ "update", "--check", "--check" }) == .invalid);
    try std.testing.expect(parse(&.{ "update", "https://example.org/" }) == .invalid);
    try std.testing.expectEqualStrings("update", parse(&.{ "https://example.org/", "-o", "update" }).download.output.?);
}

test "suggest similar flags without running them" {
    try std.testing.expectEqualStrings("--quality", suggest(parse(&.{"--quailty=720"}).unknown).?);
    try std.testing.expectEqualStrings("--output", suggest("--outpu").?);
    try std.testing.expectEqual(null, suggest("--wat"));
}

test "short options for quality, quiet and force" {
    const options = parse(&.{ "-Q", "720", "-q", "-f", "https://example.org/" }).download;
    try std.testing.expect(options.quiet and options.force);
    try std.testing.expectEqualStrings("720", options.request.videoQuality.?);
}

test "default request leaves service defaults to Cobalt" {
    const options = parse(&.{"https://example.org/a?b=c&d=1"}).download;
    const bytes = try options.encode(std.testing.allocator);
    defer std.testing.allocator.free(bytes);
    try std.testing.expectEqualStrings(
        \\{"request":{"url":"https://example.org/a?b=c&d=1"},"json":false,"all":true,"force":false,"quiet":false,"timing":false}
    , bytes);
}

test "audio, paths and gallery selection reach the worker" {
    const options = parse(&.{ "--format=opus", "https://example.org/", "-o", "a b.opus", "--index", "2", "--json", "--quiet", "--force", "--timing" }).download;
    const bytes = try options.encode(std.testing.allocator);
    defer std.testing.allocator.free(bytes);
    try std.testing.expectEqualStrings(
        \\{"request":{"url":"https://example.org/","downloadMode":"audio","audioFormat":"opus"},"output":"a b.opus","json":true,"all":false,"index":2,"force":true,"quiet":true,"timing":true}
    , bytes);
}

test "quality aliases and mute" {
    const options = parse(&.{ "https://example.org/", "--quality", "4K", "--mute" }).download;
    try std.testing.expectEqualStrings("2160", options.request.videoQuality.?);
    try std.testing.expect(options.request.downloadMode == .mute);
    try std.testing.expectEqualStrings("720", quality("720p").?);
    try std.testing.expectEqualStrings("max", quality("max").?);
}

test "invalid requests are rejected before loading the runtime" {
    const url = "https://example.org/a";
    for ([_][]const Text{
        &.{},                         &.{ url, url },            &.{"file:///etc/hosts"},             &.{"https://user@example.org"},
        &.{ url, "-o" },              &.{ url, "--output=" },    &.{ url, "--index", "0" },           &.{ url, "--all", "--index=1" },
        &.{ url, "-Q", "5k" },        &.{ url, "-a", "--mute" }, &.{ url, "--mute", "--format=ogg" }, &.{ url, "-a", "-Q", "720" },
        &.{ url, "--format", "mp4" },
    }) |args| {
        try std.testing.expect(parse(args) == .invalid);
    }
}

test "only potential YouTube hosts require V8 isolate startup" {
    try std.testing.expect(needsIsolate("https://music.YouTube.com/watch?v=a"));
    try std.testing.expect(needsIsolate("https://youtu.be/clip"));
    try std.testing.expect(!needsIsolate("https://streamable.com/clip?ref=youtube"));
}
