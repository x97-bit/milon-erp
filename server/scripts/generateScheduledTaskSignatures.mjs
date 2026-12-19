import { createHmac } from "node:crypto";

const secret = process.env.SCHEDULED_TASK_SECRET || process.env.JWT_SECRET;
if (!secret) {
  throw new Error("JWT_SECRET or SCHEDULED_TASK_SECRET is required");
}

const tasks = [
  { taskUid: "eJB7z9e5hh9ZcyrwBbEwwE", path: "/api/scheduled/backup" },
  { taskUid: "39BCte9QfHPcitWCgEESGH", path: "/api/scheduled/backup-restore-drill" },
  { taskUid: "RE4FP5CXCBvqVxdCPWBdHu", path: "/api/scheduled/warranty-check" },
];

for (const task of tasks) {
  const signature = createHmac("sha256", secret)
    .update(`milon:heartbeat:v1:POST:${task.path}:${task.taskUid}`)
    .digest("hex");
  console.log(JSON.stringify({ taskUid: task.taskUid, signature }));
}
