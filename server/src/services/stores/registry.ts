import { WooCommerceAdapter } from "./WooCommerceAdapter.js";
import { ShopifyAdapter } from "./ShopifyAdapter.js";
import {
  StoreIntegrationError,
  STORE_PLATFORMS,
  type StoreAdapter,
  type StoreContext,
  type StorePlatform,
} from "./types.js";

/**
 * Platform → adapter registry. This map is the *only* place the platform name
 * decides behaviour; adding Magento/Wix later means writing an adapter and
 * adding one line here (plus the enum value in db/schema.ts).
 */
type AdapterClass = new (ctx: StoreContext) => StoreAdapter;

const ADAPTERS: Record<StorePlatform, AdapterClass> = {
  woocommerce: WooCommerceAdapter,
  shopify: ShopifyAdapter,
};

export function isSupportedPlatform(value: string): value is StorePlatform {
  return (STORE_PLATFORMS as string[]).includes(value);
}

export function createStoreAdapter(ctx: StoreContext): StoreAdapter {
  const Adapter = ADAPTERS[ctx.platform];
  if (!Adapter) {
    throw new StoreIntegrationError(
      400,
      "not_supported",
      `No integration is available for "${ctx.platform}".`,
    );
  }
  return new Adapter(ctx);
}
