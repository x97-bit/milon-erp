import { defineConfig } from "drizzle-kit";
import "dotenv/config";

export default defineConfig({
  schema: ["./drizzle/schema.ts", "./drizzle/customerDirectorySchema.ts", "./drizzle/customerGuests.ts", "./drizzle/customerContractLinks.ts", "./drizzle/partyDirectory.ts", "./drizzle/partyVouchers.ts", "./drizzle/operationReceipts.ts", "./drizzle/rem24*.ts"],
  out: "./drizzle/migrations",
  dialect: "mysql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});
