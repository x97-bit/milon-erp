import { execFileSync } from "node:child_process";

/**
 * Historical "approved baseline" fixtures compare the current source with a
 * file as it existed at a specific commit. Filtered/shallow source archives do
 * not contain those commits, so `git show <commit>:<path>` aborts the whole
 * test file at import time (audit TST-01/TST-02 known failures).
 *
 * This helper makes the dependency explicit and portable:
 *  - baseline reachable  -> the comparison runs exactly as before;
 *  - baseline unreachable -> only the baseline comparisons are skipped, with a
 *    visible reason, and every other assertion in the file still runs;
 *  - REQUIRE_GIT_BASELINES=1 -> unreachable baselines FAIL (use in the full
 *    repository CI job so the comparison can never be silently skipped there).
 */
const required = () => process.env.REQUIRE_GIT_BASELINES === "1";

const cleanEnv = () => Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^(DATABASE|DB|MYSQL|MARIADB|TEST_DATABASE|INTEGRATION_DATABASE)/i.test(key)),
);

export function gitShowOrNull(cwd: string, revision: string, path: string): string | null {
  try {
    return execFileSync("git", ["show", `${revision}:${path}`], {
      cwd, env: cleanEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    if (required()) throw new Error(`REQUIRE_GIT_BASELINES=1 but ${revision}:${path} is not reachable: ${(error as Error).message.split("\n")[0]}`);
    return null;
  }
}

export function baselineReachable(cwd: string, revision: string): boolean {
  try {
    execFileSync("git", ["cat-file", "-e", `${revision}^{commit}`], { cwd, env: cleanEnv(), stdio: "ignore" });
    return true;
  } catch {
    if (required()) throw new Error(`REQUIRE_GIT_BASELINES=1 but commit ${revision} is not reachable`);
    return false;
  }
}
