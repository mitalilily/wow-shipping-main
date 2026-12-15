import "dotenv/config";
import { sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { isStorageConfigured } from "../config/storage.js";
import { discardInternationalDocument, readInternationalDocument, storeInternationalDocument } from "../services/internationalDocumentStorage.js";

// Upload and verify before switching a database pointer. Safe to resume.
if (!isStorageConfigured()) throw new Error("Configure document storage before migrating");
await connectDB();
try {
  let migrated = 0;
  while (true) {
    const result = await db.execute(sql`SELECT d.* FROM wowshipping_international_documents d
      WHERE d.encrypted_data NOT LIKE 'r2:v1:%'
      AND NOT EXISTS (SELECT 1 FROM wowshipping_demo_sessions s WHERE s.user_id=d.user_id)
      AND NOT EXISTS (SELECT 1 FROM wowshipping_demo_workspaces w WHERE w.user_id=d.user_id)
      ORDER BY d.created_at,d.id LIMIT 50`);
    if (!result.rows.length) break;
    for (const item of result.rows) {
      const doc = item as unknown as { id:string; user_id:string; encrypted_data:string };
      const bytes = await readInternationalDocument(doc);
      const reference = await storeInternationalDocument(doc.user_id,doc.id,bytes);
      try {
        const restored = await readInternationalDocument({...doc,encrypted_data:reference});
        if (!restored.equals(bytes)) throw new Error("Migrated document verification failed");
        const updated = await db.execute(sql`UPDATE wowshipping_international_documents SET encrypted_data=${reference} WHERE id=${doc.id}::uuid AND encrypted_data=${doc.encrypted_data} RETURNING id`);
        if (updated.rows.length) migrated++;
        else throw new Error("Document changed during migration; retry after uploads finish");
      } catch(error) { await discardInternationalDocument(doc.user_id,doc.id,reference); throw error; }
    }
  }
  console.log(JSON.stringify({migrated,storage:"R2",verified:true}));
} finally { await disconnectDB(); }
