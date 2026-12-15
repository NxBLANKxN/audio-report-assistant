CREATE TABLE transcription_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'pending' CHECK (source_type IN ('pending', 'manual')),
  transcript_text TEXT NOT NULL DEFAULT '',
  transcript_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (transcript_confirmed IN (0, 1)),
  current_step INTEGER NOT NULL DEFAULT 2 CHECK (current_step BETWEEN 2 AND 6),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX transcription_records_owner ON transcription_records(user_id, updated_at);
ALTER TABLE reports ADD COLUMN record_id TEXT REFERENCES transcription_records(id);
CREATE UNIQUE INDEX reports_record ON reports(record_id) WHERE record_id IS NOT NULL;
