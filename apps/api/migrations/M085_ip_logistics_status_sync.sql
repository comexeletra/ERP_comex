-- The informed status of an IP (logistics_status) follows the IP dates, as the status calculated from them does
-- (shipmentStatus in followup-calculations.ts and shipmentStatusSql in shipment-lines.ts):
--   delivery date             -> DELIVERED
--   BL date and arrival date  -> CUSTOMS CLEARANCE
--   BL date only              -> WAITING ARRIVAL
--   none of them              -> manual: WAITING PRODUCTION or WAITING SHIPMENT (CANCELLED is set by the guided cancellation)
-- An old value that contradicts the dates (for example WAITING ARRIVAL without a BL) becomes WAITING SHIPMENT; an empty one stays empty.
CREATE OR REPLACE FUNCTION imports.derive_logistics_status(
  informed text, bl_date date, arrival_date date, delivery_date date)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN delivery_date IS NOT NULL THEN 'DELIVERED'
    WHEN bl_date IS NOT NULL AND arrival_date IS NOT NULL THEN 'CUSTOMS CLEARANCE'
    WHEN bl_date IS NOT NULL THEN 'WAITING ARRIVAL'
    WHEN informed IS NULL OR btrim(informed) = '' THEN NULL
    WHEN upper(btrim(informed)) = 'WAITING PRODUCTION' AND arrival_date IS NULL THEN 'WAITING PRODUCTION'
    ELSE 'WAITING SHIPMENT'
  END
$$;

-- Trigger function: an active IP always stores the derived status. Cancelled, deleted and draft IPs keep theirs, and
-- the reactivation of a cancelled IP keeps the null status that M067 requires.
CREATE OR REPLACE FUNCTION imports.sync_import_process_logistics_status()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.record_status <> 'ACTIVE' OR (TG_OP = 'UPDATE' AND OLD.record_status = 'CANCELLED') THEN
    RETURN NEW;
  END IF;
  NEW.logistics_status := imports.derive_logistics_status(
    NEW.logistics_status, NEW.bl_date, NEW.arrival_date, NEW.delivery_date);
  RETURN NEW;
END;
$$;

-- Corrects the existing active IPs once. The version stays: only the informed status moves, from dates already stored.
WITH target AS (
  SELECT id, logistics_status AS old_status,
         imports.derive_logistics_status(logistics_status, bl_date, arrival_date, delivery_date) AS new_status
    FROM imports.import_process
   WHERE record_status = 'ACTIVE'
), changed AS (
  SELECT id, old_status, new_status FROM target WHERE new_status IS DISTINCT FROM old_status
), updated AS (
  UPDATE imports.import_process AS process
     SET logistics_status = changed.new_status
    FROM changed
   WHERE changed.id = process.id
  RETURNING process.id, changed.old_status, process.logistics_status AS new_status
)
INSERT INTO audit.audit_log
  (id, aggregate_type, aggregate_id, entity_type, entity_id, operation, field_name,
   old_value, new_value, actor_id, occurred_at, reason, correlation_id)
SELECT gen_random_uuid(), 'IMPORT_PROCESS', updated.id, 'IMPORT_PROCESS', updated.id,
       'HISTORICAL_BACKFILL', NULL, jsonb_build_object('logisticsStatus', updated.old_status),
       jsonb_build_object('logisticsStatus', updated.new_status),
       'migration:M085', now(), 'Informed status derived from the BL, arrival and delivery dates of the IP.',
       gen_random_uuid()
  FROM updated;

CREATE TRIGGER import_process_logistics_status_sync
  BEFORE INSERT OR UPDATE ON imports.import_process
  FOR EACH ROW EXECUTE FUNCTION imports.sync_import_process_logistics_status();
