import { update } from "./updater.ts";

try {
  const [current, executable, mode] = process.argv.slice(2);
  await update(current, executable, mode === "--check");
} catch (error) {
  console.error("cobalt update: " + error.message);
  process.exitCode = 1;
}
