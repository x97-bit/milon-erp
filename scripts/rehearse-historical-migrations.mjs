import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";

// A rehearsal, NOT a production migrator. Historical SQL in Git is immutable:
// removing duplicate ADDs from a disposable copy preserves existing installs.
const url = new URL(process.env.DATABASE_URL || "mysql://invalid/invalid");
if (process.env.RUN_DB_INTEGRATION !== "1" || process.env.NODE_ENV === "production" ||
    url.hostname !== "127.0.0.1" || url.port !== "3307" || !url.pathname.endsWith("_test")) {
  throw new Error("Historical rehearsal is restricted to RUN_DB_INTEGRATION=1, a local MySQL lab on 127.0.0.1:3307, and a *_test database.");
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "drizzle/migrations");
const temporary = await mkdtemp(path.join(tmpdir(), "milon-history-"));
const pool = mysql.createPool({ uri: process.env.DATABASE_URL, connectionLimit: 2 });

try {
  const [tables] = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE()");
  if (tables.length !== 0) throw new Error("Refusing to rehearse on a nonempty test database; create a NEW empty *_test database instead.");

  await cp(source, temporary, { recursive: true });
  const fixes = [
    {
      file: "0029_black_blue_marvel.sql",
      // The last ADD repeats the first statement in this very migration.
      old: "--> statement-breakpoint\nALTER TABLE `debt_transactions` ADD `external_maintenance_id` varchar(64);\n",
      replacement: "",
    },
    {
      file: "0030_red_jimmy_woo.sql",
      old: "ALTER TABLE `sale_items` ADD `returned_quantity` int NOT NULL DEFAULT 0;\n\nUPDATE",
      replacement: "ALTER TABLE `sale_items` ADD `returned_quantity` int NOT NULL DEFAULT 0;--> statement-breakpoint\nUPDATE",
    },
    {
      file: "0034_nosy_lifeguard.sql",
      old: "ALTER TABLE `external_maintenance` ADD `expected_completion_date` varchar(10);\nCREATE INDEX",
      replacement: "CREATE INDEX",
    },
    {
      file: "0037_calm_hammerhead.sql",
      old: "ALTER TABLE `sales` ADD `status` varchar(20) NOT NULL DEFAULT 'posted';--> statement-breakpoint\n",
      replacement: "",
    },
  ];
  for (const { file, old, replacement } of fixes) {
    const filename = path.join(temporary, file);
    const content = await readFile(filename, "utf8");
    if (content.split(old).length !== 2) throw new Error(`Unexpected historical migration content: ${file}`);
    await writeFile(filename, content.replace(old, replacement));
    console.log(`Rehearsal copy: normalized one historical statement in ${file}`);
  }
  const journal = await readFile(path.join(temporary, "meta/_journal.json"), "utf8");
  const migrations = readMigrationFiles({ migrationsFolder: temporary });
  if (migrations.length !== JSON.parse(journal).entries.length ||
      migrations.some((item) => item.sql.some((statement) => !statement.trim()))) {
    throw new Error("The temporary rehearsal contains an empty SQL statement or an incomplete journal.");
  }
  await migrate(drizzle(pool), { migrationsFolder: temporary });
  const [[result]] = await pool.query("SELECT COUNT(*) AS count FROM __drizzle_migrations");
  console.log(`Historical migration rehearsal completed: ${result.count} journal entries.`);
} finally {
  await pool.end();
  await rm(temporary, { recursive: true, force: true });
}
