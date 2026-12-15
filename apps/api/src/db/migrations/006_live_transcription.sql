CREATE TABLE live_transcription_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  record_id TEXT NOT NULL REFERENCES transcription_records(id) ON DELETE CASCADE,
  audio_id TEXT NOT NULL REFERENCES record_audio(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('starting','listening','finished','failed','cancelled')),
  next_sequence INTEGER NOT NULL DEFAULT 0,
  samples INTEGER NOT NULL DEFAULT 0,
  last_digest TEXT,
  confirmed_count INTEGER NOT NULL DEFAULT 0,
  characters INTEGER NOT NULL DEFAULT 0,
  provisional_json TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX live_transcription_record ON live_transcription_sessions(user_id, record_id, created_at);
CREATE UNIQUE INDEX live_transcription_one_active ON live_transcription_sessions((1)) WHERE status IN ('starting','listening');
CREATE TABLE live_transcription_segments (
  session_id TEXT NOT NULL REFERENCES live_transcription_sessions(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  start_seconds REAL NOT NULL CHECK(start_seconds >= 0),
  end_seconds REAL NOT NULL CHECK(end_seconds > start_seconds),
  text TEXT NOT NULL,
  PRIMARY KEY(session_id, ordinal)
);
