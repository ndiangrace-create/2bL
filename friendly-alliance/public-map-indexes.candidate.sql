-- Additive public-map indexes only; no access or data changes.
-- Match the existing RPC city normalization, keyset order and consent filter.
begin;
create index friendly_stores_public_city_page on friendly_alliance.stores
 (tenant_id,(replace(city,'臺','台')),id) where status='active' and public_consent;
create index friendly_photos_public_store_order on friendly_alliance.photos
 (store_id,sort_order,id) where public_consent;
commit;
