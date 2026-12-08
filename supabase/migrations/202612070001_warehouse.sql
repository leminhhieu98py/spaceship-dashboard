BEGIN;

CREATE SCHEMA IF NOT EXISTS logistics;
CREATE SCHEMA IF NOT EXISTS warehouse;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'spaceship_reader') THEN
    CREATE ROLE spaceship_reader NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'spaceship_bi_reader') THEN
    CREATE ROLE spaceship_bi_reader NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

CREATE TABLE logistics.datasets (
  workspace_id uuid NOT NULL,
  dataset_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  version text NOT NULL CHECK (length(version) BETWEEN 1 AND 128),
  first_order date NOT NULL,
  last_order date NOT NULL,
  first_delivery date,
  last_delivery date,
  as_of date NOT NULL,
  order_as_of date,
  row_count bigint NOT NULL CHECK (row_count > 0),
  state text NOT NULL CHECK (state IN ('loading', 'ready')),
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, dataset_id),
  UNIQUE (workspace_id, version),
  CHECK (first_order <= last_order AND last_order <= as_of),
  CHECK (last_order <= order_as_of AND order_as_of <= as_of),
  CHECK ((first_delivery IS NULL) = (last_delivery IS NULL)),
  CHECK (first_delivery <= last_delivery AND last_delivery <= as_of)
);

CREATE TABLE logistics.orders (
  workspace_id uuid NOT NULL,
  dataset_id uuid NOT NULL,
  client_id text NOT NULL,
  order_id text NOT NULL,
  order_date date NOT NULL,
  delivery_date date,
  status text NOT NULL CHECK (status IN ('delivered', 'delayed', 'in_transit', 'exception', 'canceled')),
  carrier text NOT NULL,
  destination text NOT NULL,
  origin text NOT NULL,
  sku text NOT NULL,
  category text NOT NULL,
  region text NOT NULL,
  warehouse text NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  order_value_usd numeric(12, 2) CHECK (order_value_usd BETWEEN 0 AND 10000000),
  is_promotion boolean,
  PRIMARY KEY (workspace_id, dataset_id, client_id, order_id),
  FOREIGN KEY (workspace_id, dataset_id) REFERENCES logistics.datasets(workspace_id, dataset_id),
  CHECK (delivery_date >= order_date)
);

CREATE INDEX orders_by_order_date ON logistics.orders (workspace_id, dataset_id, order_date);
CREATE INDEX orders_by_delivery_date ON logistics.orders (workspace_id, dataset_id, delivery_date) WHERE delivery_date IS NOT NULL;
CREATE INDEX orders_by_carrier_date ON logistics.orders (workspace_id, dataset_id, lower(carrier), order_date);
CREATE INDEX orders_by_sku_date ON logistics.orders (workspace_id, dataset_id, lower(sku), order_date);
CREATE INDEX orders_by_category_date ON logistics.orders (workspace_id, dataset_id, lower(category), order_date);

CREATE TABLE logistics.reader_scopes (
  login_role name NOT NULL,
  workspace_id uuid NOT NULL,
  dataset_id uuid NOT NULL,
  PRIMARY KEY (login_role, workspace_id, dataset_id),
  FOREIGN KEY (workspace_id, dataset_id) REFERENCES logistics.datasets(workspace_id, dataset_id)
);

REVOKE ALL ON SCHEMA logistics, warehouse FROM PUBLIC;
GRANT USAGE ON SCHEMA logistics, warehouse TO spaceship_reader, spaceship_bi_reader;
ALTER TABLE logistics.reader_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE logistics.datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE logistics.orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY readers_see_own_scopes ON logistics.reader_scopes FOR SELECT TO spaceship_reader, spaceship_bi_reader
  USING (login_role = current_user);
GRANT SELECT (workspace_id, dataset_id) ON logistics.reader_scopes TO spaceship_reader, spaceship_bi_reader;
CREATE POLICY readers_datasets ON logistics.datasets FOR SELECT TO spaceship_reader, spaceship_bi_reader
  USING (state = 'ready' AND (workspace_id, dataset_id) IN (SELECT workspace_id, dataset_id FROM logistics.reader_scopes));
CREATE POLICY readers_orders ON logistics.orders FOR SELECT TO spaceship_reader, spaceship_bi_reader
  USING ((workspace_id, dataset_id) IN (SELECT workspace_id, dataset_id FROM logistics.reader_scopes));
GRANT SELECT ON logistics.datasets, logistics.orders TO spaceship_reader;
GRANT SELECT (workspace_id, dataset_id, order_date, delivery_date, status, carrier, region, warehouse, category, quantity, order_value_usd, is_promotion)
  ON logistics.orders TO spaceship_bi_reader;

CREATE VIEW warehouse.daily_logistics WITH (security_invoker = true) AS
SELECT workspace_id, dataset_id, order_date, carrier, region, warehouse, category,
  count(*) AS order_count,
  count(*) FILTER (WHERE delivery_date IS NOT NULL AND status = 'delivered') AS on_time_count,
  count(*) FILTER (WHERE delivery_date IS NOT NULL AND status = 'delayed') AS delayed_count,
  count(*) FILTER (WHERE delivery_date IS NOT NULL AND status IN ('delivered', 'delayed')) AS completed_count,
  sum(delivery_date - order_date) FILTER (WHERE delivery_date IS NOT NULL AND status IN ('delivered', 'delayed')) AS completed_transit_days,
  coalesce(sum(quantity) FILTER (WHERE status <> 'canceled'), 0) AS ordered_units,
  sum(order_value_usd) FILTER (WHERE status <> 'canceled') AS recorded_order_value_usd,
  count(order_value_usd) FILTER (WHERE status <> 'canceled') AS valued_orders,
  count(*) FILTER (WHERE status <> 'canceled' AND is_promotion) AS promotional_orders,
  count(is_promotion) FILTER (WHERE status <> 'canceled') AS promotion_known_orders
FROM logistics.orders
GROUP BY workspace_id, dataset_id, order_date, carrier, region, warehouse, category;

GRANT SELECT ON warehouse.daily_logistics TO spaceship_reader, spaceship_bi_reader;

CREATE VIEW warehouse.daily_deliveries WITH (security_invoker = true) AS
SELECT workspace_id, dataset_id, delivery_date, carrier, region, warehouse, category,
  count(*) FILTER (WHERE status = 'delivered') AS on_time_count,
  count(*) FILTER (WHERE status = 'delayed') AS delayed_count,
  count(*) FILTER (WHERE status IN ('delivered', 'delayed')) AS completed_count,
  sum(delivery_date - order_date) FILTER (WHERE status IN ('delivered', 'delayed')) AS completed_transit_days
FROM logistics.orders
WHERE delivery_date IS NOT NULL
GROUP BY workspace_id, dataset_id, delivery_date, carrier, region, warehouse, category;

GRANT SELECT ON warehouse.daily_deliveries TO spaceship_reader, spaceship_bi_reader;
COMMIT;
