CREATE TABLE record_audio (
  record_id TEXT PRIMARY KEY REFERENCES transcription_records(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('microphone', 'upload')),
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  duration_seconds REAL NOT NULL CHECK (duration_seconds > 0),
  created_at TEXT NOT NULL
);
-- Queue file deletion in the same transaction as metadata deletion. Failed
-- filesystem operations can then be retried without removing a referenced file.
CREATE TABLE audio_garbage (storage_key TEXT PRIMARY KEY);
CREATE TRIGGER record_audio_deleted AFTER DELETE ON record_audio BEGIN
  INSERT OR IGNORE INTO audio_garbage(storage_key) VALUES (OLD.storage_key);
END;
