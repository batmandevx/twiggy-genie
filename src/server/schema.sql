CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY,
  email         text UNIQUE,                 -- null only for users minted by /api/eval/token
  name          text NOT NULL,
  password_hash text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id      uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  diet         text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens    text[] NOT NULL DEFAULT '{}',
  budget       integer CHECK (budget > 0),
  city         text NOT NULL,
  address_line text NOT NULL,
  lat          double precision NOT NULL,
  lng          double precision NOT NULL
);

-- Bearer tokens. Only a SHA-256 hash is stored, so a database leak does not leak access.
CREATE TABLE IF NOT EXISTS tokens (
  token_hash text PRIMARY KEY,
  id         uuid NOT NULL UNIQUE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('session','mcp')),
  label      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS tokens_user ON tokens(user_id);

CREATE TABLE IF NOT EXISTS restaurants (
  id               text PRIMARY KEY,
  name             text NOT NULL,
  city             text NOT NULL,
  cuisine          text NOT NULL,
  description_raw  text NOT NULL,            -- untrusted, never leaves the server
  description      text NOT NULL,            -- sanitised at seed time
  description_flagged boolean NOT NULL,
  lat              double precision NOT NULL,
  lng              double precision NOT NULL,
  rating           real NOT NULL,
  open_hours       text NOT NULL,
  is_open          boolean NOT NULL,
  price_band       integer NOT NULL
);
CREATE INDEX IF NOT EXISTS restaurants_city ON restaurants(city);

CREATE TABLE IF NOT EXISTS dishes (
  id            text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  name          text NOT NULL,
  veg_type      text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly boolean NOT NULL,
  spice_level   integer NOT NULL,
  allergens     text[] NOT NULL,
  price         integer NOT NULL CHECK (price > 0),
  prep_minutes  integer NOT NULL,
  rating        real NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);

-- One live cart per user, from one restaurant at a time.
CREATE TABLE IF NOT EXISTS carts (
  user_id         uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id   text REFERENCES restaurants(id),
  version         integer NOT NULL DEFAULT 0,       -- bumped on every change; confirmations pin it
  extra_diets     text[] NOT NULL DEFAULT '{}',     -- stricter rules stated for this order only
  extra_allergens text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS cart_items (
  user_id  uuid NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id             uuid PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id  text NOT NULL REFERENCES restaurants(id),
  status         text NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  total          integer NOT NULL,
  prep_minutes   integer NOT NULL,
  travel_minutes integer NOT NULL,
  address_line   text NOT NULL,
  placed_at      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_active ON orders(status) WHERE status NOT IN ('DELIVERED','CANCELLED');

CREATE TABLE IF NOT EXISTS order_items (
  order_id   uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id    text NOT NULL REFERENCES dishes(id),
  name       text NOT NULL,
  unit_price integer NOT NULL,
  quantity   integer NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_events (
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status   text NOT NULL,
  at       timestamptz NOT NULL,
  PRIMARY KEY (order_id, status)
);

-- A confirmation is a one-time permit to buy exactly one version of one user's cart.
CREATE TABLE IF NOT EXISTS confirmations (
  id_hash      text PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_version integer NOT NULL,
  fingerprint  text NOT NULL,               -- hash of items, prices and address
  total        integer NOT NULL,
  stage        integer NOT NULL CHECK (stage IN (1,2)),
  reasons      text[] NOT NULL DEFAULT '{}',
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  order_id     uuid REFERENCES orders(id)
);
CREATE INDEX IF NOT EXISTS confirmations_user ON confirmations(user_id);

CREATE TABLE IF NOT EXISTS conversations (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  state      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- OAuth for assistants that connect with a URL and a login instead of a pasted key.
CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id  text PRIMARY KEY,
  data       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One sign-in attempt. It has a request id until the user allows it, then a code that works once.
CREATE TABLE IF NOT EXISTS oauth_grants (
  request_hash   text PRIMARY KEY,
  client_id      text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  redirect_uri   text NOT NULL,
  code_challenge text NOT NULL,
  state          text,
  user_id        uuid REFERENCES users(id) ON DELETE CASCADE,
  code_hash      text UNIQUE,
  expires_at     timestamptz NOT NULL
);

-- A share link that lets friends add dishes to one user's cart.
CREATE TABLE IF NOT EXISTS group_links (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token      text NOT NULL UNIQUE,           -- kept readable so the host can copy the link again
  expires_at timestamptz NOT NULL
);
ALTER TABLE cart_items ADD COLUMN IF NOT EXISTS added_by text[] NOT NULL DEFAULT '{}';
