import "dotenv/config";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { initializeDatabase } from "../db/initialize.js";
import { applyAdditiveMigrations } from "../services/additiveMigrations.js";
import { ensureOperationsSchema } from "../services/operationsSchema.js";
import { seedReferenceData } from "../services/referenceData.js";
import { seedPlans } from "../services/plan.js";
import { seedAdminRolePresets } from "../seeds/rolePresets.js";

try {
  await connectDB();
  console.log(JSON.stringify({ bootstrap: await initializeDatabase(db) }));
  console.log(JSON.stringify({ migrations: await applyAdditiveMigrations() }));
  await ensureOperationsSchema();
  await seedPlans();
  await seedAdminRolePresets();
  console.log(JSON.stringify({ referenceData: await seedReferenceData() }));
} finally {
  await disconnectDB();
}
