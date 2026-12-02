import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { users } from "../db/schema.js";
import { UserRole } from "../models/User.js";
import { hashPassword } from "../services/auth.js";
import logger from "../config/logger.js";
import { brand } from "../config/brand.js";


/**
 * Ensures the bootstrap superadmin exists on every server start.
 * Safe to call multiple times.
 *
 * Migration behavior: an existing seed account with role=admin is upgraded
 * to superadmin (one-time bump as part of the scoping rollout).
 */
export async function seedAdminUser(): Promise<void> {
  const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL?.trim();
  const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    logger.info("[Seed] Bootstrap admin not configured — skipping");
    return;
  }
  try {
    const existing = await db.query.users.findFirst({
      where: eq(users.email, ADMIN_EMAIL),
    });

    if (existing) {
      if (existing.role === UserRole.ADMIN) {
        await db.update(users)
          .set({ role: UserRole.SUPERADMIN, updatedAt: new Date() })
          .where(eq(users.id, existing.id));
        logger.info(`[Seed] Promoted bootstrap admin → superadmin: ${ADMIN_EMAIL}`);
      } else {
        logger.info("[Seed] Bootstrap superadmin already exists — skipping");
      }
      return;
    }

    const passwordHash = await hashPassword(ADMIN_PASSWORD);

    await db.insert(users).values({
      email: ADMIN_EMAIL,
      passwordHash,
      role: UserRole.SUPERADMIN,
      firstName: brand.name,
      lastName: "Admin",
      name: `${brand.name} Admin`,
      isVerified: true,
      isActive: true,
      onboardingComplete: true,
    });

    logger.info(`[Seed] Bootstrap superadmin created: ${ADMIN_EMAIL}`);
  } catch (err) {
    logger.error("[Seed] Failed to create bootstrap superadmin", err);
  }
}
