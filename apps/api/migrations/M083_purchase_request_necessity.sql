-- Necessity date of the SC, as the Protheus listing of SCs (mata110, column "Necessidade") shows it. It is optional and
-- additive: the SC import fills it and the SC screen shows it; the product items keep their own necessity date.
ALTER TABLE procurement.purchase_request
  ADD COLUMN necessity_date date NULL;

COMMENT ON COLUMN procurement.purchase_request.necessity_date IS 'Necessity date of the SC (earliest of its items in the Protheus listing); optional.';
