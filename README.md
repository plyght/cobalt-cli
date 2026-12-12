**Cobalt CLI** downloads public videos, audio and galleries on Apple silicon Macs. The Zig command runs [Cobalt's extractors](https://github.com/imputnet/cobalt/tree/a636575b09de1fc55d9b8cd98cac88f5f2f16b42/api) on your Mac using a bundled Node runtime. It starts a temporary loopback listener for streams that need one and exits after the download. Docker and a hosted Cobalt instance are unnecessary.

Install FFmpeg on your PATH for merging streams and converting audio. For a fresh install, download the archive and checksum from the [latest release](https://github.com/plyght/cobalt-cli/releases/latest). Run these commands in the download folder.

```sh
shasum -a 256 -c cobalt-macos-arm64.tar.gz.sha256 &&
  mkdir -p "$HOME/.local" &&
  tar -xzkf cobalt-macos-arm64.tar.gz -C "$HOME/.local"
```

Make sure `~/.local/bin` is on your PATH. Keep the bundled runtime alongside the command under the same install prefix.

```sh
cobalt 'https://youtu.be/jNQXAC9IVRw'
cobalt --audio -o clip.mp3 'https://streamable.com/p9cln4'
cobalt -Q max --json -o ~/Downloads/ 'https://youtu.be/jNQXAC9IVRw'
cobalt --help
cobalt update --check
cobalt update
```

The updater checks public GitHub releases without login. It verifies the archive against GitHub's SHA-256 digest, tests the new executable and runtime, then switches the command to the new installation. The previous files stay on disk. Downloads print saved paths to stdout. Use `--json` for structured output. Progress and errors go to stderr.

The CLI adapts Cobalt 11.7.1 to call extractors directly, handle local FFmpeg streams, and read service credentials from the environment. Vimeo, Dailymotion, Tumblr and VK require separate credentials. Source sites may decline some downloads even when metadata is available.

To build from source, use Zig 0.17.1, Bun 1.4.5, Node 22 and FFmpeg. Run `bun install --frozen-lockfile --ignore-scripts` followed by `bun run check`. The built command is `zig-out/bin/cobalt`. The build fetches the pinned upstream revision and checks its archive hash.

To publish, increase the stable `version` in `package.json` and push to `main`. GitHub Actions checks the build, tags the tested commit and publishes the archive and checksum. The Release workflow can also be run manually for a missed release.
