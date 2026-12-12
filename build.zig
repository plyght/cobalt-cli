const std = @import("std");

pub fn build(b: *std.Build) !void {
    const manifest = try std.json.parseFromSliceLeaky(struct { version: []const u8 }, b.allocator, @embedFile("package.json"), .{ .ignore_unknown_fields = true });
    _ = try std.SemanticVersion.parse(manifest.version);
    const options = b.addOptions();
    options.addOption([]const u8, "version", manifest.version);
    const cli = b.createModule(.{
        .root_source_file = b.path("src/main.zig"),
        .target = b.standardTargetOptions(.{}),
        .optimize = b.standardOptimizeOption(.{}),
    });
    cli.addOptions("build_options", options);
    const exe = b.addExecutable(.{ .name = "cobalt", .root_module = cli });
    b.installArtifact(exe);

    const check = b.addExecutable(.{ .name = "cobalt-check", .root_module = cli });
    b.step("check", "Type-check the CLI").dependOn(&check.step);
    const tests = b.addTest(.{ .root_module = cli });
    b.step("test", "Run the CLI tests").dependOn(&b.addRunArtifact(tests).step);

    const paths = [_]std.Build.LazyPath{ b.path("build.zig"), b.path("src/main.zig") };
    const fmt = b.addFmt(.{ .paths = &paths, .check = true });
    b.step("fmt-check", "Check Zig formatting").dependOn(&fmt.step);
    const lint = b.step("lint", "Check Zig syntax and static diagnostics");
    for (paths) |path| {
        const ast = std.Build.Step.Run.create(b, "zig ast-check");
        ast.addFileArg(.zig_exe);
        ast.addArg("ast-check");
        ast.addFileArg(path);
        lint.dependOn(&ast.step);
    }
}
