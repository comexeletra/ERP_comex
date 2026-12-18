-- Load of the MRP workbook (docs/superpowers/specs/2026-12-18-mrp-plan-load-design.md): the date the commercial
-- plan was received ("Recebimento Plano", sheet Status PO's) of each SC and PO. It is a reference load like the
-- ones of M082: the rows are kept as the workbook gave them, the latest load is the one in force, and loads and
-- rows are never changed or deleted. It writes nothing into SCs, POs or the catalog; the screens only suggest
-- the date when an SC or a PO is created.
ALTER TABLE catalog.reference_load DROP CONSTRAINT reference_load_kind_check;
ALTER TABLE catalog.reference_load
  ADD CONSTRAINT reference_load_kind_check CHECK (kind IN ('PRODUCT_DATABASE', 'MANUFACTURER_LIST', 'MRP_PLAN'));

CREATE TABLE catalog.reference_mrp_plan_row (
  load_id uuid NOT NULL REFERENCES catalog.reference_load(id) ON DELETE RESTRICT,
  source_row integer NOT NULL CHECK (source_row > 0),
  po_number varchar(40) NOT NULL DEFAULT '',
  sc_number varchar(40) NOT NULL DEFAULT '',
  plan_received_date date NOT NULL,
  PRIMARY KEY (load_id, source_row),
  CONSTRAINT reference_mrp_plan_row_key CHECK (length(btrim(po_number)) > 0 OR length(btrim(sc_number)) > 0)
);
-- The lookup compares numbers without zeros on the left, spaces or case.
CREATE INDEX ix_reference_mrp_plan_row_sc ON catalog.reference_mrp_plan_row (load_id, (ltrim(upper(btrim(sc_number)), '0')));
CREATE INDEX ix_reference_mrp_plan_row_po ON catalog.reference_mrp_plan_row (load_id, (ltrim(upper(btrim(po_number)), '0')));

CREATE TRIGGER reference_mrp_plan_row_immutable BEFORE UPDATE OR DELETE ON catalog.reference_mrp_plan_row
  FOR EACH ROW EXECUTE FUNCTION catalog.refuse_reference_row_change();

DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['import_erp_app', 'import_erp_hml_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('GRANT SELECT, INSERT ON catalog.reference_mrp_plan_row TO %I', role_name);
    END IF;
  END LOOP;
END;
$$;
