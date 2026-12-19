// Development only: worker threads ignore `--import tsx` in execArgv, so register tsx
// inside the thread and then load the TypeScript worker. Production uses dist/face-worker.js.
import { register } from "tsx/esm/api";
register();
await import("./worker.ts");
