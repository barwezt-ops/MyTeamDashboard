CREATE TABLE IF NOT EXISTS agents (
  code TEXT PRIMARY KEY, first_name TEXT, full_name TEXT, account TEXT, account2 TEXT,
  dtl TEXT, tl TEXT, stl TEXT, title TEXT, hire_date TEXT, last_working_day TEXT,
  owner_group TEXT CHECK(owner_group IN ('mine','covered')), active INTEGER DEFAULT 1,
  first_seen TEXT, last_seen TEXT
);
CREATE TABLE IF NOT EXISTS roster_snapshots (
  week_of TEXT, code TEXT, dtl TEXT, tl TEXT, account TEXT, PRIMARY KEY (week_of, code)
);
CREATE TABLE IF NOT EXISTS roster_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, code TEXT,
  type TEXT CHECK(type IN ('new','left','moved','rejoined','department')), detail TEXT
);
CREATE TABLE IF NOT EXISTS schedule_days (
  code TEXT, date TEXT, raw TEXT, status TEXT, shift_start TEXT, synced_at TEXT, PRIMARY KEY (code, date)
);
CREATE TABLE IF NOT EXISTS attendance_days (
  code TEXT, date TEXT, raw TEXT, status TEXT, missing TEXT, synced_at TEXT, PRIMARY KEY (code, date)
);
CREATE TABLE IF NOT EXISTS discrepancies (
  id TEXT PRIMARY KEY, code TEXT, date TEXT, rule_id TEXT, severity TEXT, missing TEXT, source TEXT,
  state TEXT DEFAULT 'open', tl_comment TEXT DEFAULT '', auto_cleared INTEGER DEFAULT 0,
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, date TEXT, what_happened TEXT, what_was_said TEXT,
  next_step TEXT, follow_up_date TEXT, done INTEGER DEFAULT 0, created_at TEXT
);
CREATE TABLE IF NOT EXISTS sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT, started_at TEXT, finished_at TEXT, ok INTEGER,
  rows_read INTEGER, rows_kept INTEGER, warnings TEXT /* JSON array */, error TEXT
);
CREATE INDEX IF NOT EXISTS idx_sched_date ON schedule_days(date);
CREATE INDEX IF NOT EXISTS idx_att_date ON attendance_days(date);
CREATE INDEX IF NOT EXISTS idx_disc_state ON discrepancies(state, date);
CREATE TABLE IF NOT EXISTS schedule_members (code TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS attendance_paste_details (
  code TEXT NOT NULL, date TEXT NOT NULL, fields TEXT NOT NULL, PRIMARY KEY (date, code)
);
CREATE TABLE IF NOT EXISTS attendance_mtd_snapshots (
  sync_date TEXT NOT NULL, code TEXT NOT NULL, cycle_start TEXT NOT NULL, cycle_end TEXT NOT NULL,
  fields TEXT NOT NULL, PRIMARY KEY (sync_date, code)
);
CREATE INDEX IF NOT EXISTS idx_mtd_cycle ON attendance_mtd_snapshots(cycle_start, code, sync_date);
CREATE TABLE IF NOT EXISTS attendance_paste_state (
  id INTEGER PRIMARY KEY CHECK (id=1), fingerprint TEXT NOT NULL, last_changed_at TEXT NOT NULL,
  team_code_count INTEGER, diagnostics TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS line_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, changed_at TEXT NOT NULL,
  changed_on TEXT NOT NULL, line TEXT NOT NULL, account TEXT NOT NULL, template TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_line_code ON line_history(code,changed_at);
CREATE TABLE IF NOT EXISTS qa_evaluations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, date TEXT NOT NULL,
  score REAL NOT NULL CHECK(score>=0 AND score<=100), form TEXT NOT NULL DEFAULT '',
  autofail INTEGER NOT NULL DEFAULT 0, account TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS qa_state (
  id INTEGER PRIMARY KEY CHECK (id=1), fingerprint TEXT NOT NULL, last_changed_at TEXT NOT NULL,
  row_count INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS coachings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, date TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('corrective','recognition','follow-up')),
  reasons TEXT NOT NULL, evidence TEXT NOT NULL, what_happened TEXT NOT NULL,
  what_was_said TEXT NOT NULL, next_step TEXT NOT NULL, acknowledged INTEGER NOT NULL CHECK(acknowledged IN (0,1)),
  measure TEXT NOT NULL DEFAULT 'none', target REAL, created_at TEXT NOT NULL
);
-- Keep coachings unchanged so the prior release can still SELECT * into its strict backup schema.
CREATE TABLE IF NOT EXISTS coaching_details (
  coaching_id INTEGER PRIMARY KEY REFERENCES coachings(id),
  objective TEXT, went_well TEXT, could_be_better TEXT, action_items TEXT,
  support TEXT, expectations TEXT, topics TEXT,
  source TEXT NOT NULL DEFAULT 'app' CHECK(source IN ('app','outside')), updated_at TEXT
);
-- New preferences stay outside the prior release's strict owner_settings JSON.
CREATE TABLE IF NOT EXISTS coaching_preferences (
  id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS coaching_followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT, coaching_id INTEGER NOT NULL REFERENCES coachings(id),
  code TEXT NOT NULL, date TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','done','kept','not kept'))
);
CREATE TABLE IF NOT EXISTS private_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, date TEXT NOT NULL,
  body TEXT NOT NULL, tags TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS flag_dismissals (
  id TEXT PRIMARY KEY, facts TEXT NOT NULL, reason TEXT NOT NULL, dismissed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS owner_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Comments stay local and are deliberately excluded from all backup/export payloads.
CREATE TABLE IF NOT EXISTS attendance_sheet_comments (
  code TEXT NOT NULL,
  date TEXT NOT NULL,
  note TEXT NOT NULL,
  label TEXT,
  status TEXT,
  explained INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (code,date)
);
CREATE TABLE IF NOT EXISTS attendance_corrections (
  code TEXT NOT NULL,
  date TEXT NOT NULL,
  label TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT NOT NULL,
  PRIMARY KEY (code,date)
);

CREATE TABLE IF NOT EXISTS break_incidents (
 id TEXT PRIMARY KEY, code TEXT NOT NULL, date TEXT NOT NULL, cycle_start TEXT NOT NULL,
 shift_start TEXT, shift_end TEXT, break_time TEXT, duration_min INTEGER, type TEXT NOT NULL,
 action TEXT NOT NULL, cascade_state TEXT NOT NULL CHECK(cascade_state IN ('not cascaded','cascaded','disputed')),
 feedback_text TEXT NOT NULL DEFAULT '', final_status TEXT NOT NULL, synced_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_break_cycle ON break_incidents(cycle_start,code);
CREATE TABLE IF NOT EXISTS roaming_incidents (
 id TEXT PRIMARY KEY, code TEXT NOT NULL, date TEXT NOT NULL, cycle_start TEXT NOT NULL,
 time TEXT, action TEXT NOT NULL, cascade_state TEXT NOT NULL CHECK(cascade_state IN ('not cascaded','cascaded','disputed')),
 feedback_text TEXT NOT NULL DEFAULT '', final_status TEXT NOT NULL, synced_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_roaming_cycle ON roaming_incidents(cycle_start,code);

CREATE TABLE IF NOT EXISTS call_days (
 code TEXT NOT NULL, date TEXT NOT NULL,
 queue_calls REAL NOT NULL DEFAULT 0,
 callbacks REAL NOT NULL DEFAULT 0,
 missed_callbacks REAL NOT NULL DEFAULT 0,
 outbound REAL NOT NULL DEFAULT 0,
 total_calls REAL NOT NULL DEFAULT 0,
 missed_calls REAL NOT NULL DEFAULT 0,
 ring_offers REAL NOT NULL DEFAULT 0,
 talk_sec REAL NOT NULL DEFAULT 0,
 wrap_sec REAL NOT NULL DEFAULT 0,
 acw_sec REAL NOT NULL DEFAULT 0,
 handle_sec REAL NOT NULL DEFAULT 0,
 break_sec REAL NOT NULL DEFAULT 0,
 other_sec REAL NOT NULL DEFAULT 0,
 logon_sec REAL NOT NULL DEFAULT 0,
 available_sec REAL NOT NULL DEFAULT 0,
 ring_sec REAL NOT NULL DEFAULT 0,
 chat_sec REAL NOT NULL DEFAULT 0,
 flag TEXT NOT NULL DEFAULT '', synced_at TEXT NOT NULL, PRIMARY KEY(code,date)
);

CREATE TABLE IF NOT EXISTS call_preferences (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
-- WFM comments never enter automatic exports or JSON backups.
CREATE TABLE IF NOT EXISTS attendance_row_context (
 code TEXT NOT NULL, date TEXT NOT NULL, leave_label TEXT NOT NULL DEFAULT '',
 leave_status TEXT NOT NULL DEFAULT 'Unknown', wfm_comment TEXT NOT NULL DEFAULT '', PRIMARY KEY(code,date)
);
CREATE TABLE IF NOT EXISTS status_label_mappings (label TEXT PRIMARY KEY, status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attendance_preferences (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attendance_exclusions (code TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS owner_departures (code TEXT PRIMARY KEY, last_working_day TEXT NOT NULL, kind TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS schedule_review_dismissals (id INTEGER PRIMARY KEY CHECK(id=1), members TEXT NOT NULL);
-- Owner overrides of a day. Notes stay local; backups omit them.
CREATE TABLE IF NOT EXISTS day_overrides (
 code TEXT NOT NULL, date TEXT NOT NULL, late INTEGER NOT NULL DEFAULT 0, missing INTEGER NOT NULL DEFAULT 0,
 brk INTEGER NOT NULL DEFAULT 0, absence INTEGER NOT NULL DEFAULT 0, half TEXT NOT NULL DEFAULT '',
 shift_start TEXT NOT NULL DEFAULT '', shift_end TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
 note TEXT NOT NULL DEFAULT '', facts TEXT NOT NULL DEFAULT '{}', PRIMARY KEY(code,date)
);
CREATE TABLE IF NOT EXISTS item_actions (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, facts TEXT NOT NULL DEFAULT '[]', until TEXT NOT NULL DEFAULT '',
 reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review_lists (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity_log (
 id INTEGER PRIMARY KEY AUTOINCREMENT, batch TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL,
 code TEXT NOT NULL DEFAULT '', date TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
 table_name TEXT NOT NULL, row_key TEXT NOT NULL, before TEXT, after TEXT, undone_at TEXT
);
-- People. The departure note stays local; backups omit it.
CREATE TABLE IF NOT EXISTS departure_details (code TEXT PRIMARY KEY, note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS departure_checks (code TEXT NOT NULL, item TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY(code,item));
CREATE TABLE IF NOT EXISTS agent_pauses (
 code TEXT NOT NULL, from_date TEXT NOT NULL, to_date TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL, PRIMARY KEY(code,from_date)
);
CREATE TABLE IF NOT EXISTS coaching_excused (code TEXT NOT NULL, cycle_from TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(code,cycle_from));
-- Agents added by hand before the TEAM tab lists them. merged=1 once it does.
CREATE TABLE IF NOT EXISTS owner_agents (
 code TEXT PRIMARY KEY, first_name TEXT NOT NULL, full_name TEXT NOT NULL, account TEXT NOT NULL DEFAULT '',
 line TEXT NOT NULL DEFAULT '', hire_date TEXT NOT NULL DEFAULT '', merged INTEGER NOT NULL DEFAULT 0
);
-- Schedule: the owner's weekly patterns and one-off changes.
CREATE TABLE IF NOT EXISTS schedule_patterns (
 code TEXT NOT NULL, start_date TEXT NOT NULL, pattern TEXT NOT NULL, PRIMARY KEY(code,start_date)
);
CREATE TABLE IF NOT EXISTS schedule_changes (
 code TEXT NOT NULL, date TEXT NOT NULL, raw TEXT NOT NULL, status TEXT NOT NULL,
 shift_start TEXT NOT NULL DEFAULT '', shift_end TEXT NOT NULL DEFAULT '', PRIMARY KEY(code,date)
);
CREATE TABLE IF NOT EXISTS schedule_preferences (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
-- WFM follow-up. wfm_requests is the owner's record; wfm_seen notes when a TL
-- comment was first read and what WFM showed then.
CREATE TABLE IF NOT EXISTS wfm_requests (
 code TEXT NOT NULL, date TEXT NOT NULL, requested TEXT NOT NULL DEFAULT '', asked_on TEXT NOT NULL,
 prior_answer TEXT NOT NULL DEFAULT '', closed TEXT NOT NULL DEFAULT '', PRIMARY KEY(code,date)
);
CREATE TABLE IF NOT EXISTS wfm_seen (
 code TEXT NOT NULL, date TEXT NOT NULL, first_seen TEXT NOT NULL, original TEXT NOT NULL, PRIMARY KEY(code,date)
);
CREATE TABLE IF NOT EXISTS followup_preferences (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS finished_changes (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS comfort_preferences (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_changes (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
-- A roster update refused because too many people vanished, until the owner answers.
CREATE TABLE IF NOT EXISTS roster_hold (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
-- Company KPI rules the owner entered, and monthly reviews by cycle.
CREATE TABLE IF NOT EXISTS kpi_preferences (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mpr_records (code TEXT NOT NULL, cycle_from TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(code,cycle_from));
-- How the outbound team is scored, and the numbers the owner types for a cycle.
CREATE TABLE IF NOT EXISTS outbound_preferences (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outbound_numbers (cycle_from TEXT PRIMARY KEY, value TEXT NOT NULL);
