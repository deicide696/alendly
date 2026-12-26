-- Times are epoch milliseconds (UTC). Columns that end in _enc hold AES-GCM text: see src/worker/crypto.ts.

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  hostname TEXT UNIQUE,
  settings TEXT NOT NULL CHECK (json_valid(settings)),
  -- How many future bookings one person may hold, by the door they came through.
  max_future_public INTEGER NOT NULL DEFAULT 1 CHECK (max_future_public BETWEEN 1 AND 50),
  max_future_private INTEGER NOT NULL DEFAULT 4 CHECK (max_future_private BETWEEN 1 AND 50),
  private_link_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
) STRICT;

-- Logo and fonts of the project, served at /brand/<name>.
CREATE TABLE project_files (
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  hash TEXT NOT NULL,
  body_base64 TEXT NOT NULL,
  PRIMARY KEY (project_id, name)
) STRICT;

-- Every authorization text ever shown. A version never changes once stored.
CREATE TABLE consent_texts (
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  body TEXT NOT NULL,
  policy_url TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, version)
) STRICT;

CREATE TRIGGER consent_texts_are_final
BEFORE UPDATE ON consent_texts
BEGIN
  SELECT RAISE(ABORT, 'consent_text_is_final');
END;

CREATE TABLE hosts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  time_zone TEXT NOT NULL,
  -- 'none' takes bookings without reading any calendar: for local work and demos.
  calendar TEXT NOT NULL DEFAULT 'google' CHECK (calendar IN ('google', 'none')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  session_version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (project_id, slug),
  UNIQUE (project_id, email)
) STRICT;

CREATE TABLE google_connections (
  host_id TEXT PRIMARY KEY REFERENCES hosts (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  refresh_token_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'broken')),
  calendar_id TEXT NOT NULL DEFAULT 'primary',
  busy_calendar_ids TEXT NOT NULL DEFAULT '["primary"]' CHECK (json_valid(busy_calendar_ids)),
  connected_at INTEGER NOT NULL,
  broken_at INTEGER
) STRICT;

CREATE TABLE schedule_rules (
  host_id TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- 1 = Monday
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  PRIMARY KEY (host_id, weekday, start_time),
  CHECK (start_time < end_time)
) STRICT;

-- A date with its own hours. '[]' is a closed day.
CREATE TABLE date_overrides (
  host_id TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  hours TEXT NOT NULL CHECK (json_valid(hours)),
  PRIMARY KEY (host_id, day)
) STRICT;

CREATE TABLE event_types (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_label TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  in_public INTEGER NOT NULL DEFAULT 1 CHECK (in_public IN (0, 1)),
  in_private INTEGER NOT NULL DEFAULT 1 CHECK (in_private IN (0, 1)),
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 5 AND 720),
  step_min INTEGER NOT NULL DEFAULT 30 CHECK (step_min BETWEEN 5 AND 720),
  buffer_before_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_before_min BETWEEN 0 AND 240),
  buffer_after_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_after_min BETWEEN 0 AND 240),
  min_notice_min INTEGER NOT NULL DEFAULT 1440 CHECK (min_notice_min >= 0),
  change_notice_min INTEGER NOT NULL DEFAULT 1440 CHECK (change_notice_min >= 0),
  max_days_ahead INTEGER NOT NULL DEFAULT 30 CHECK (max_days_ahead BETWEEN 1 AND 365),
  allow_companion INTEGER NOT NULL DEFAULT 0 CHECK (allow_companion IN (0, 1)),
  assignment TEXT NOT NULL DEFAULT 'availability' CHECK (assignment IN ('availability', 'equal')),
  rotation_since INTEGER NOT NULL, -- reset when a host joins or leaves
  UNIQUE (project_id, slug)
) STRICT;

-- One row is a one-to-one event. Two or more are a round robin.
CREATE TABLE event_type_hosts (
  event_type_id TEXT NOT NULL REFERENCES event_types (id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
  priority INTEGER NOT NULL DEFAULT 2,
  PRIMARY KEY (event_type_id, host_id)
) STRICT;

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  email_fp TEXT NOT NULL, -- HMAC of the e-mail, to find it without reading it
  data_enc TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id, email_fp)
) STRICT;

CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  event_type_id TEXT NOT NULL REFERENCES event_types (id),
  host_id TEXT NOT NULL REFERENCES hosts (id),
  contact_id TEXT REFERENCES contacts (id) ON DELETE SET NULL,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  blocked_from INTEGER NOT NULL, -- the meeting plus its buffers
  blocked_to INTEGER NOT NULL,
  -- 'held' keeps a slot busy for a while without an appointment: see book() in src/worker/db/bookings.ts.
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'canceled', 'held')),
  held_until INTEGER,
  canceled_by TEXT CHECK (canceled_by IN ('client', 'host', 'calendar')),
  client_time_zone TEXT NOT NULL,
  details_enc TEXT,
  meeting_enc TEXT,
  revision INTEGER NOT NULL DEFAULT 1, -- grows with every move or cancellation
  change_id TEXT NOT NULL, -- of the last write, so its jobs are queued only if it happened
  synced_revision INTEGER NOT NULL DEFAULT 0, -- the last one the calendar has
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id, idempotency_key),
  CHECK (starts_at < ends_at AND blocked_from <= starts_at AND blocked_to >= ends_at),
  CHECK ((status = 'held') = (held_until IS NOT NULL))
) STRICT;

CREATE INDEX bookings_host_time ON bookings (host_id, blocked_to) WHERE status <> 'canceled';
CREATE INDEX bookings_contact ON bookings (contact_id, starts_at);
CREATE INDEX bookings_event_type ON bookings (event_type_id, host_id, created_at);

-- SQLite has no exclusion constraint, so two triggers keep a host from having two bookings at once,
-- whatever the code does. D1 runs one write at a time, so nothing slips between the check and the write.
CREATE TRIGGER bookings_no_overlap_insert
BEFORE INSERT ON bookings
WHEN NEW.status <> 'canceled'
BEGIN
  SELECT RAISE(ABORT, 'slot_taken') WHERE EXISTS (
    SELECT 1 FROM bookings b
     WHERE b.host_id = NEW.host_id AND b.status <> 'canceled'
       AND b.blocked_to > NEW.blocked_from AND b.blocked_from < NEW.blocked_to
       AND (b.held_until IS NULL OR b.held_until > NEW.updated_at));
END;

CREATE TRIGGER bookings_no_overlap_update
BEFORE UPDATE OF host_id, status, blocked_from, blocked_to ON bookings
WHEN NEW.status <> 'canceled'
BEGIN
  SELECT RAISE(ABORT, 'slot_taken') WHERE EXISTS (
    SELECT 1 FROM bookings b
     WHERE b.id <> NEW.id AND b.host_id = NEW.host_id AND b.status <> 'canceled'
       AND b.blocked_to > NEW.blocked_from AND b.blocked_from < NEW.blocked_to
       AND (b.held_until IS NULL OR b.held_until > NEW.updated_at));
END;

CREATE TABLE consents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts (id) ON DELETE SET NULL,
  booking_id TEXT REFERENCES bookings (id) ON DELETE SET NULL,
  version TEXT NOT NULL,
  given_as TEXT NOT NULL CHECK (given_as IN ('self', 'guardian')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (project_id, version) REFERENCES consent_texts (project_id, version)
) STRICT;

CREATE INDEX consents_contact ON consents (contact_id, version);

-- One-time codes by e-mail. The code itself is derived from the id and a secret, never stored.
CREATE TABLE access_codes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('client', 'host')),
  email_fp TEXT NOT NULL,
  email_enc TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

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
  run_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  done_at INTEGER,
  failed_at INTEGER,
  last_error TEXT -- a code of ours, never a message from a service
) STRICT;

CREATE INDEX jobs_due ON jobs (run_at) WHERE done_at IS NULL AND failed_at IS NULL;
CREATE INDEX jobs_booking ON jobs (booking_id, kind);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY, -- an HMAC: neither an address nor an e-mail can be read back
  hits INTEGER NOT NULL,
  resets_at INTEGER NOT NULL
) STRICT;
