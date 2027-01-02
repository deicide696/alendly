-- Times are epoch milliseconds (UTC). Columns that end in _enc hold AES-GCM text: see src/worker/crypto.ts.
--
-- Everything lives in a schema of its own. Supabase publishes the schema "public" through its Data API,
-- and nothing of Alendly may be read from there.

CREATE SCHEMA IF NOT EXISTS alendly;
SET LOCAL search_path = alendly, pg_catalog;

-- Lets an exclusion constraint compare a text for equality.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA alendly;

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  hostname TEXT UNIQUE,
  settings JSONB NOT NULL,
  -- How many future bookings one person may hold, by the door they came through.
  max_future_public INTEGER NOT NULL DEFAULT 1 CHECK (max_future_public BETWEEN 1 AND 50),
  max_future_private INTEGER NOT NULL DEFAULT 4 CHECK (max_future_private BETWEEN 1 AND 50),
  private_link_version INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL
);

-- Logo and fonts of the project, served at /brand/<name>.
CREATE TABLE project_files (
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  hash TEXT NOT NULL,
  body_base64 TEXT NOT NULL,
  PRIMARY KEY (project_id, name)
);

-- Every authorization text ever shown. A version never changes once stored.
CREATE TABLE consent_texts (
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  body TEXT NOT NULL,
  policy_url TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (project_id, version)
);

CREATE FUNCTION refuse_consent_text_change() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'consent_text_is_final';
END $$;

CREATE TRIGGER consent_texts_are_final
BEFORE UPDATE ON consent_texts FOR EACH ROW EXECUTE FUNCTION refuse_consent_text_change();

CREATE TABLE hosts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL CHECK (email = lower(email)), -- where the notices go
  google_accounts TEXT[] NOT NULL, -- who may enter the panel, as mailbox() writes them
  time_zone TEXT NOT NULL,
  -- 'none' takes bookings without reading any calendar: for local work and demos.
  calendar TEXT NOT NULL DEFAULT 'google' CHECK (calendar IN ('google', 'none')),
  active BOOLEAN NOT NULL DEFAULT true,
  session_version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (project_id, slug),
  UNIQUE (project_id, email)
);

CREATE TABLE google_connections (
  host_id TEXT PRIMARY KEY REFERENCES hosts (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  refresh_token_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'broken')),
  calendar_id TEXT NOT NULL DEFAULT 'primary',
  busy_calendar_ids JSONB NOT NULL DEFAULT '["primary"]',
  connected_at BIGINT NOT NULL,
  broken_at BIGINT
);

CREATE TABLE schedule_rules (
  host_id TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- 1 = Monday
  start_time TEXT NOT NULL CHECK (start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  end_time TEXT NOT NULL CHECK (end_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  PRIMARY KEY (host_id, weekday, start_time),
  CHECK (start_time < end_time)
);

-- A date with its own hours. '[]' is a closed day.
CREATE TABLE date_overrides (
  host_id TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
  day TEXT NOT NULL CHECK (day ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]$'),
  hours JSONB NOT NULL,
  PRIMARY KEY (host_id, day)
);

CREATE TABLE event_types (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  page TEXT NOT NULL DEFAULT '', -- where it is offered: '' is the main page
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_label TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  in_public BOOLEAN NOT NULL DEFAULT true,
  in_private BOOLEAN NOT NULL DEFAULT true,
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 5 AND 720),
  step_min INTEGER NOT NULL DEFAULT 30 CHECK (step_min BETWEEN 5 AND 720),
  buffer_before_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_before_min BETWEEN 0 AND 240),
  buffer_after_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_after_min BETWEEN 0 AND 240),
  min_notice_min INTEGER NOT NULL DEFAULT 1440 CHECK (min_notice_min >= 0),
  change_notice_min INTEGER NOT NULL DEFAULT 1440 CHECK (change_notice_min >= 0),
  max_days_ahead INTEGER NOT NULL DEFAULT 30 CHECK (max_days_ahead BETWEEN 1 AND 365),
  allow_companion BOOLEAN NOT NULL DEFAULT false,
  assignment TEXT NOT NULL DEFAULT 'availability' CHECK (assignment IN ('availability', 'equal')),
  rotation_since BIGINT NOT NULL, -- reset when a host joins or leaves
  UNIQUE (project_id, slug)
);

-- One row is a one-to-one event. Two or more are a round robin.
CREATE TABLE event_type_hosts (
  event_type_id TEXT NOT NULL REFERENCES event_types (id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
  priority INTEGER NOT NULL DEFAULT 2,
  PRIMARY KEY (event_type_id, host_id)
);

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  -- HMAC of the e-mail, to find it without reading it. Only of whom the professional wrote down with
  -- a phone alone, NULL.
  email_fp TEXT,
  phone_fp TEXT, -- the same of the phone, which several people may share
  google_fp TEXT, -- the same of their Google account, when Google does not run their mailbox
  data_enc TEXT NOT NULL,
  client_of TEXT[] NOT NULL DEFAULT '{}', -- pages they already come to, in the word of the professional
  claimed BOOLEAN NOT NULL, -- somebody proved to be them; until then, their invitation is good
  session_version INTEGER NOT NULL DEFAULT 1, -- a device that remembers an older one is forgotten
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE (project_id, email_fp),
  CHECK (email_fp IS NOT NULL OR phone_fp IS NOT NULL)
);

CREATE INDEX contacts_phone ON contacts (project_id, phone_fp);

CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  event_type_id TEXT NOT NULL REFERENCES event_types (id),
  host_id TEXT NOT NULL REFERENCES hosts (id),
  contact_id TEXT REFERENCES contacts (id) ON DELETE SET NULL,
  starts_at BIGINT NOT NULL,
  ends_at BIGINT NOT NULL,
  blocked_from BIGINT NOT NULL, -- the meeting plus its buffers
  blocked_to BIGINT NOT NULL,
  -- 'held' keeps a slot busy for a while without an appointment: see book() in src/worker/db/bookings.ts.
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'canceled', 'held')),
  held_until BIGINT,
  canceled_by TEXT CHECK (canceled_by IN ('client', 'host', 'calendar')),
  moved_by TEXT CHECK (moved_by IN ('client', 'host', 'calendar')), -- the last time
  private_link_version INTEGER, -- of the private link it came through; NULL for the public page
  client_time_zone TEXT NOT NULL,
  details_enc TEXT,
  meeting_enc TEXT,
  revision INTEGER NOT NULL DEFAULT 1, -- grows with every move or cancellation
  change_id TEXT NOT NULL, -- of the last write, so its jobs are queued only if it happened
  synced_revision INTEGER NOT NULL DEFAULT 0, -- the last one the calendar has
  idempotency_key TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE (project_id, idempotency_key),
  CHECK (starts_at < ends_at AND blocked_from <= starts_at AND blocked_to >= ends_at),
  CHECK ((status = 'held') = (held_until IS NOT NULL)),
  -- A host never has two bookings at once, whatever the code does. book() and move() take out the
  -- held slots whose time ran out before they write.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    host_id WITH =, int8range(blocked_from, blocked_to) WITH &&
  ) WHERE (status <> 'canceled')
);

CREATE INDEX bookings_host_time ON bookings (host_id, blocked_to) WHERE status <> 'canceled';
CREATE INDEX bookings_contact ON bookings (contact_id, starts_at);
CREATE INDEX bookings_event_type ON bookings (event_type_id, host_id, created_at);

CREATE TABLE consents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts (id) ON DELETE SET NULL,
  booking_id TEXT REFERENCES bookings (id) ON DELETE SET NULL,
  version TEXT NOT NULL,
  given_as TEXT NOT NULL CHECK (given_as IN ('self', 'guardian')),
  created_at BIGINT NOT NULL,
  FOREIGN KEY (project_id, version) REFERENCES consent_texts (project_id, version)
);

CREATE INDEX consents_contact ON consents (contact_id, version);

-- One-time codes by e-mail. The code itself is derived from the id and a secret, never stored.
CREATE TABLE access_codes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  email_enc TEXT NOT NULL, -- of nobody, when no contact has the phone that asked for it
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at BIGINT,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX access_codes_expiry ON access_codes (expires_at);

-- What is left to do outside the database. It carries ids only, never a name or an e-mail.
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  booking_id TEXT REFERENCES bookings (id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts (id) ON DELETE CASCADE,
  host_id TEXT REFERENCES hosts (id) ON DELETE CASCADE,
  access_code_id TEXT REFERENCES access_codes (id) ON DELETE CASCADE,
  revision INTEGER, -- of the booking when it was queued; an older one is dropped
  run_at BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until BIGINT,
  done_at BIGINT,
  failed_at BIGINT,
  last_error TEXT, -- a code of ours, never a message from a service
  position BIGINT GENERATED ALWAYS AS IDENTITY -- jobs of the same moment run in the order they came
);

CREATE INDEX jobs_due ON jobs (run_at, position) WHERE done_at IS NULL AND failed_at IS NULL;
CREATE INDEX jobs_booking ON jobs (booking_id, kind);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY, -- an HMAC: neither an address nor an e-mail can be read back
  hits INTEGER NOT NULL,
  resets_at BIGINT NOT NULL
);

-- One row: which ALENDLY_SECRET sealed what is here, without telling it. Publishing with another one
-- stops there, because nothing would open again.
CREATE TABLE installation (
  only_one BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_one),
  key_check TEXT NOT NULL
);

-- Nobody works as the owner of the database. The Worker reads and writes rows, the daily copy only
-- reads them, and neither can change or drop a table. Both come without a password and cannot sign
-- in: `alendly deploy` lets the first one in, and whoever wants the second gives it one by hand.
DO $$
DECLARE
  role TEXT;
  name TEXT;
BEGIN
  FOREACH role IN ARRAY ARRAY['alendly_worker', 'alendly_backup'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', role);
    END IF;
    EXECUTE format('GRANT USAGE ON SCHEMA alendly TO %I', role);
  END LOOP;
  GRANT SELECT ON migrations TO alendly_backup;
  -- With row security on and policies for these two, the tables stay shut to every other role even if
  -- somebody publishes the schema by mistake.
  FOR name IN SELECT tablename FROM pg_tables WHERE schemaname = 'alendly' AND tablename <> 'migrations'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO alendly_worker', name);
    EXECUTE format('CREATE POLICY worker ON %I TO alendly_worker USING (true) WITH CHECK (true)', name);
    EXECUTE format('GRANT SELECT ON %I TO alendly_backup', name);
    EXECUTE format('CREATE POLICY backup ON %I FOR SELECT TO alendly_backup USING (true)', name);
  END LOOP;
END $$;
