// Test-only independent-process probe. IPC models the connector boundary; this
// does not claim Redis integration, SQL evidence or production timing guarantees.
import { createBusinessFreshnessHints } from "./businessFreshness";
import { createV6FBusinessFreshness } from "./v6FBusinessFreshnessTransport";

let sequence = 0;
const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
const hints = createV6FBusinessFreshness(createBusinessFreshnessHints(), () => ({
  eval: (script, numberOfKeys, ...args) => new Promise((resolve, reject) => {
    const id = ++sequence;
    waiting.set(id, { resolve, reject });
    process.send!({ eval: id, script, numberOfKeys, args });
  }),
}));
process.on("message", async (message: any) => {
  if (message.evalResult) {
    const promise = waiting.get(message.evalResult);
    waiting.delete(message.evalResult);
    if (message.error) promise?.reject(Error(message.error)); else promise?.resolve(message.value);
    return;
  }
  try {
    let value: unknown;
    if (message.action === "read") value = await hints.read(message.store, message.cursor);
    else if (message.action === "commit") {
      for (const path of message.paths) hints.committed(message.store, path);
      await hints.flush(); value = true;
    } else throw Error("Unsupported probe action");
    process.send!({ response: message.id, value });
  } catch (error) { process.send!({ response: message.id, error: String(error) }); }
});
process.send!({ ready: true, pid: process.pid });
