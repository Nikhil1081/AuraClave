/**
 * Imports users from the legacy `backend/data/users.json` store into MongoDB.
 *
 * The JSON file was the only user store before 2.0, and it lived on Render's
 * ephemeral disk, so it was wiped on every deploy. Whatever survives in the
 * repo is imported here.
 *
 * bcrypt hashes are carried over as-is, so existing passwords keep working;
 * nobody has to reset anything. Legacy ids were UUIDs and are not valid
 * ObjectIds, so MongoDB assigns new ones — the old ids were not referenced by
 * anything else, so nothing breaks.
 *
 * Safe to run more than once: an email that already exists is skipped, never
 * overwritten.
 *
 *   npm run migrate:users              # import
 *   npm run migrate:users -- --dry-run # report only
 */
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { User } from "../models/User.js";
import { UserSettings } from "../models/UserSettings.js";
import { logger } from "../config/logger.js";

interface LegacyUser {
  id?: string;
  email?: string;
  passwordHash?: string;
  fullName?: string;
  avatarUrl?: string;
  createdAt?: string;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const LEGACY_FILE = path.resolve(here, "../../data/users.json");

async function main() {
  const dryRun = process.argv.includes("--dry-run");

  let raw: string;
  try {
    raw = await fs.readFile(LEGACY_FILE, "utf-8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      console.log(`No legacy user file at ${LEGACY_FILE}. Nothing to migrate.`);
      return;
    }
    throw error;
  }

  let legacy: LegacyUser[];
  try {
    legacy = JSON.parse(raw) as LegacyUser[];
  } catch {
    throw new Error(`${LEGACY_FILE} is not valid JSON. Fix or remove it before migrating.`);
  }

  if (!Array.isArray(legacy) || legacy.length === 0) {
    console.log("The legacy user file holds no users. Nothing to migrate.");
    return;
  }

  console.log(`Found ${legacy.length} legacy user(s)${dryRun ? " (dry run)" : ""}.`);

  if (!dryRun) await connectDatabase();

  let imported = 0;
  let skipped = 0;
  let invalid = 0;

  for (const record of legacy) {
    const email = record.email?.trim().toLowerCase();

    // A user without a usable email or hash cannot sign in, so importing one
    // would only create an account nobody can reach.
    if (!email || !email.includes("@") || !record.passwordHash) {
      console.log(`  skip (incomplete record): ${record.email ?? record.id ?? "unknown"}`);
      invalid += 1;
      continue;
    }

    if (dryRun) {
      console.log(`  would import: ${email}`);
      imported += 1;
      continue;
    }

    const existing = await User.findOne({ email });
    if (existing) {
      console.log(`  skip (already in MongoDB): ${email}`);
      skipped += 1;
      continue;
    }

    const created = await User.create({
      email,
      passwordHash: record.passwordHash,
      fullName: record.fullName?.trim() || email.split("@")[0],
      avatarUrl: record.avatarUrl ?? "",
      // These accounts predate email verification, so they start unverified.
      emailVerified: false,
      createdAt: record.createdAt ? new Date(record.createdAt) : new Date()
    });

    await UserSettings.create({ user: created._id });
    console.log(`  imported: ${email}`);
    imported += 1;
  }

  console.log(
    `\n${dryRun ? "Dry run" : "Migration"} complete — imported ${imported}, skipped ${skipped}, incomplete ${invalid}.`
  );

  if (!dryRun && imported > 0) {
    console.log(
      "\nThese accounts keep their existing passwords. You can now delete backend/data/users.json;\n" +
        "it is no longer read at runtime."
    );
  }
}

main()
  .catch((error) => {
    logger.error("User migration failed", { message: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  })
  .finally(() => void disconnectDatabase());
