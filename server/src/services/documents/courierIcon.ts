import { downloadDocument } from "../storage.js";
import logger from "../../config/logger.js";

/** Only read icons uploaded for this courier, never arbitrary image URLs. */
export async function courierPdfIcon(courier: { id: string; logo?: string | null } | null | undefined): Promise<Buffer | null> {
  if (!courier?.logo) return null;
  const match = /^\/api\/public\/courier-icon\/([0-9a-f-]{36})\/([0-9a-f-]{36}\.(?:png|jpg))$/i.exec(courier.logo);
  if (!match || match[1].toLowerCase() !== courier.id.toLowerCase()) return null;
  try {
    return (await downloadDocument(`courier-icons/${match[1]}/${match[2]}`)).buffer;
  } catch (error) {
    logger.warn(`[Documents] Courier icon unavailable for ${courier.id}: ${String(error)}`);
    return null;
  }
}
