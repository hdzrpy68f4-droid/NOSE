-- NOSE for dispensaries: which aroma families a store's shoppers lean toward,
-- as weekly totals. PARSER-HANDOFF s14, "Aroma demand".
--
-- 1. TOTALS, NEVER A PERSON. A shopper who says yes in the widget adds one to
--    a week and six shares to its sums. No row is ever written for one
--    contribution, and nothing here can be taken apart again: no identifier, no
--    time of day, no list of what was bought.
-- 2. ONE STORE AT A TIME, BY THE DATABASE. Row level security is on for these
--    two tables from the first day: nose_b2b sees and writes only the rows of
--    the store named in b2b.store_id, set for one transaction
--    (lib/b2b-demand.js, inStore). With nothing set it sees none. The tables
--    made earlier are not changed here: their policies are a rollout of their own.
-- 3. A THIRD KIND OF KEY. view (nvk_...) opens the store's demand page and
--    nothing else: it uploads nothing, reads no feed and takes no vote.
--
-- Once applied, this file is immutable. Change any of it in a new migration.

ALTER TABLE b2b.store_keys DROP CONSTRAINT store_keys_kind_check;
ALTER TABLE b2b.store_keys ADD CONSTRAINT store_keys_kind_check CHECK (kind IN ('secret', 'public', 'view'));
COMMENT ON TABLE b2b.store_keys IS
  'A store''s keys, as SHA-256 hashes only: secret ones for uploads, public ones for the feed, view ones for the demand page. A key works until the day it is revoked.';

CREATE TABLE b2b.demand_weeks (
  store_id      bigint  NOT NULL REFERENCES b2b.stores (id),
  week          date    NOT NULL CHECK (extract(isodow FROM week) = 1),   -- the Monday, UTC
  contributions integer NOT NULL CHECK (contributions >= 1),
  -- Sums of shares in tenths of a percent: one contribution adds 1000 in all.
  citrus        bigint  NOT NULL CHECK (citrus >= 0),
  earthy        bigint  NOT NULL CHECK (earthy >= 0),
  spice         bigint  NOT NULL CHECK (spice >= 0),
  pine          bigint  NOT NULL CHECK (pine >= 0),
  floral        bigint  NOT NULL CHECK (floral >= 0),
  herbal        bigint  NOT NULL CHECK (herbal >= 0),
  PRIMARY KEY (store_id, week),
  CONSTRAINT shares_add_up CHECK (citrus + earthy + spice + pine + floral + herbal = contributions::bigint * 1000)
);
COMMENT ON TABLE b2b.demand_weeks IS
  'One row per store and UTC week: how many contributions, and the sums of their six family shares. Never one contribution on its own.';

CREATE TABLE b2b.demand_products (
  store_id   bigint  NOT NULL,
  week       date    NOT NULL,
  product_id text    NOT NULL CHECK (product_id = btrim(product_id) AND length(product_id) BETWEEN 1 AND 200
                                     AND product_id !~ '[[:cntrl:]]'),
  close      integer NOT NULL CHECK (close >= 0),
  related    integer NOT NULL CHECK (related >= 0),
  PRIMARY KEY (store_id, week, product_id),
  FOREIGN KEY (store_id, week) REFERENCES b2b.demand_weeks (store_id, week),
  CONSTRAINT matched_at_least_once CHECK (close + related >= 1)
);
COMMENT ON TABLE b2b.demand_products IS
  'One row per store, UTC week and product: how many contributions it was a Close match or a Related profile for.';

CREATE TRIGGER demand_weeks_refuse_personal_fields BEFORE INSERT OR UPDATE ON b2b.demand_weeks
  FOR EACH ROW EXECUTE FUNCTION b2b.refuse_personal_fields();
CREATE TRIGGER demand_products_refuse_personal_fields BEFORE INSERT OR UPDATE ON b2b.demand_products
  FOR EACH ROW EXECUTE FUNCTION b2b.refuse_personal_fields();

ALTER TABLE b2b.demand_weeks    ENABLE ROW LEVEL SECURITY;
ALTER TABLE b2b.demand_products ENABLE ROW LEVEL SECURITY;
CREATE POLICY demand_weeks_one_store ON b2b.demand_weeks
  FOR ALL TO nose_b2b
  USING      (store_id = (SELECT NULLIF(current_setting('b2b.store_id', true), '')::bigint))
  WITH CHECK (store_id = (SELECT NULLIF(current_setting('b2b.store_id', true), '')::bigint));
CREATE POLICY demand_products_one_store ON b2b.demand_products
  FOR ALL TO nose_b2b
  USING      (store_id = (SELECT NULLIF(current_setting('b2b.store_id', true), '')::bigint))
  WITH CHECK (store_id = (SELECT NULLIF(current_setting('b2b.store_id', true), '')::bigint));

GRANT SELECT, INSERT, UPDATE ON b2b.demand_weeks, b2b.demand_products TO nose_b2b;

DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
      EXECUTE pg_catalog.format('REVOKE ALL ON b2b.demand_weeks, b2b.demand_products FROM %I', r);
    END IF;
  END LOOP;
END
$$;
