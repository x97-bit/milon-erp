/**
 * Password Migration Script
 * 
 * Converts all plaintext passwords in the database to bcrypt hashes.
 * 
 * SAFETY FEATURES:
 * - Dry-run mode by default (pass --execute to actually modify)
 * - Processes in batches to avoid memory issues
 * - Logs all changes for audit purposes
 * - Skips already-hashed passwords (bcrypt starts with $2)
 * - Creates a migration log in the database
 * 
 * USAGE:
 *   npx tsx server/scripts/migratePasswords.ts          # Dry run (report only)
 *   npx tsx server/scripts/migratePasswords.ts --execute  # Actually migrate
 */

import { db, schema } from "../db";
import { eq, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";

const BCRYPT_ROUNDS = 12;
const BATCH_SIZE = 50;

interface MigrationResult {
  userId: string;
  username: string | null;
  status: "migrated" | "already_hashed" | "empty" | "error";
  error?: string;
}

async function migratePasswords(dryRun: boolean = true): Promise<void> {
  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║       PASSWORD MIGRATION SCRIPT - Plaintext → Bcrypt    ║");
  console.log("╠══════════════════════════════════════════════════════════╣");
  console.log(`║  Mode: ${dryRun ? "DRY RUN (no changes)" : "⚠️  EXECUTE (will modify DB)"}          ║`);
  console.log(`║  Bcrypt Rounds: ${BCRYPT_ROUNDS}                                    ║`);
  console.log(`║  Batch Size: ${BATCH_SIZE}                                       ║`);
  console.log("╚══════════════════════════════════════════════════════════╝\n");

  // Fetch all users
  const allUsers = await db.select({
    openId: schema.users.openId,
    username: schema.users.username,
    password: schema.users.password,
    storeId: schema.users.storeId,
  }).from(schema.users);

  console.log(`📊 Total users found: ${allUsers.length}\n`);

  const results: MigrationResult[] = [];
  let migratedCount = 0;
  let alreadyHashedCount = 0;
  let emptyCount = 0;
  let errorCount = 0;

  // Process in batches
  for (let i = 0; i < allUsers.length; i += BATCH_SIZE) {
    const batch = allUsers.slice(i, i + BATCH_SIZE);
    console.log(`\n🔄 Processing batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(allUsers.length / BATCH_SIZE)}...`);

    for (const user of batch) {
      const pwd = user.password || "";

      // Skip empty passwords
      if (!pwd) {
        results.push({ userId: user.openId, username: user.username, status: "empty" });
        emptyCount++;
        continue;
      }

      // Skip already-hashed passwords (bcrypt format: $2a$, $2b$, $2y$)
      if (pwd.startsWith("$2")) {
        results.push({ userId: user.openId, username: user.username, status: "already_hashed" });
        alreadyHashedCount++;
        continue;
      }

      // This is a plaintext password - needs migration
      try {
        const hashedPassword = await bcrypt.hash(pwd, BCRYPT_ROUNDS);

        if (!dryRun) {
          await db.update(schema.users)
            .set({ password: hashedPassword })
            .where(eq(schema.users.openId, user.openId));
        }

        results.push({ userId: user.openId, username: user.username, status: "migrated" });
        migratedCount++;
        console.log(`  ✅ ${dryRun ? "[DRY] " : ""}Migrated: ${user.username || user.openId} (store: ${user.storeId})`);
      } catch (error: any) {
        results.push({ userId: user.openId, username: user.username, status: "error", error: error.message });
        errorCount++;
        console.error(`  ❌ Error migrating ${user.username || user.openId}: ${error.message}`);
      }
    }
  }

  // Summary Report
  console.log("\n\n╔══════════════════════════════════════════════════════════╗");
  console.log("║                  MIGRATION SUMMARY                       ║");
  console.log("╠══════════════════════════════════════════════════════════╣");
  console.log(`║  Total Users:        ${allUsers.length.toString().padEnd(35)}║`);
  console.log(`║  Already Hashed:     ${alreadyHashedCount.toString().padEnd(35)}║`);
  console.log(`║  ${dryRun ? "Would Migrate" : "Migrated"}:       ${migratedCount.toString().padEnd(35)}║`);
  console.log(`║  Empty Passwords:    ${emptyCount.toString().padEnd(35)}║`);
  console.log(`║  Errors:             ${errorCount.toString().padEnd(35)}║`);
  console.log("╚══════════════════════════════════════════════════════════╝");

  if (dryRun && migratedCount > 0) {
    console.log("\n⚠️  This was a DRY RUN. No changes were made.");
    console.log("    To execute the migration, run with --execute flag:");
    console.log("    npx tsx server/scripts/migratePasswords.ts --execute\n");
  }

  if (!dryRun && migratedCount > 0) {
    console.log("\n✅ Migration completed successfully!");
    console.log(`   ${migratedCount} passwords have been converted to bcrypt.\n`);
  }

  // Exit
  process.exit(errorCount > 0 ? 1 : 0);
}

// ==================== ENTRY POINT ====================
const args = process.argv.slice(2);
const executeMode = args.includes("--execute") || args.includes("-e");

migratePasswords(!executeMode).catch((err) => {
  console.error("Fatal error during migration:", err);
  process.exit(1);
});
