-- Reclassify existing Shipmozo domestic services using the approved catalogue.
-- Preserve international and other unrelated tags, IDs, prices and account mappings.
UPDATE couriers
SET business_type = (coalesce(business_type,'[]'::jsonb) - 'b2b' - 'b2c') ||
  jsonb_build_array(CASE WHEN regexp_replace(lower(name),'[^a-z0-9]','','g') IN ('dpworldb2bltl','dtdcb2bltl','delhiveryb2b10cftfordenseload','delhiveryb2bltl','delhiveryb2bltln1special','delhiveryb2bltlii','delhiverysuratspclltl','ekartb2b','gatib2bltl','movinb2bltlair','movinb2bltlsurface','rivigoltlb2b','tciexpressltlb2b','xpressbeesltlb2b') THEN 'b2b' ELSE 'b2c' END),
  updated_at = now()
WHERE service_provider = 'shipmozo'
  AND (business_type ? 'b2b' OR business_type ? 'b2c');
