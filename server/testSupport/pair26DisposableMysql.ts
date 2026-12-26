import assert from "node:assert/strict";
import { readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { networkInterfaces } from "node:os";

/** Verify the locked disposable wrapper before connecting or resetting fixtures. */
export function pair26DisposableMysql(target: { url: string; name: string }) {
  assert.equal(process.env.NODE_ENV, "test");
  const url = new URL(target.url);
  assert.equal(url.hostname, "127.0.0.1");
  assert.ok(["3306", "3356"].includes(url.port));
  assert.equal(url.pathname, "/" + target.name);
  assert.equal(url.search, "");
  assert.equal(url.hash, "");
  const root = process.env.XM_DISPOSABLE_LAB ?? "";
  assert.match(root, /^\/home\/ubuntu\/xm-repair24\/rc25\/db-[a-z0-9_-]{8}$/);
  assert.equal(realpathSync(root), root);
  const directory = statSync(root);
  assert.equal(directory.uid, process.getuid!());
  assert.equal(directory.mode & 0o077, 0);
  assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
  const marker = JSON.parse(readFileSync(root + "/scope", "utf8"));
  assert.equal(marker.source, target.name);
  assert.notEqual(marker.source, marker.target);
  assert.equal(marker.pid, Number(readFileSync(root + "/lab.pid", "utf8")));
  // The privileged wrapper verifies separation from the host before dropping
  // privileges; its mysqld must share this loopback-only network namespace.
  assert.equal(readlinkSync("/proc/self/ns/net"), readlinkSync(`/proc/${marker.pid}/ns/net`));
  assert.ok(statSync(root + "/local.sock").isSocket());
  return (scope: Record<string, unknown>) => {
    assert.equal(scope.db, target.name);
    // A TCP bridge changes the client port, never mysqld's @@port.
    assert.equal(scope.port, 3306);
    assert.equal(scope.path, root + "/data/");
    assert.equal(scope.uuid, marker.uuid);
    assert.equal(scope.durable, 1);
  };
}
