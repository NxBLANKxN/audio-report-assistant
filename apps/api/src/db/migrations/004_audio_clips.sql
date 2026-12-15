DROP TRIGGER record_audio_deleted;
ALTER TABLE record_audio RENAME TO record_audio_v3;
CREATE TABLE record_audio (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES transcription_records(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('microphone', 'upload')),
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
  duration_seconds REAL NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'complete')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
INSERT INTO record_audio (id, record_id, storage_key, original_name, origin, mime_type, byte_size, duration_seconds, created_at, status)
  SELECT substr(storage_key, 1, 36), record_id, storage_key, original_name, origin, mime_type, byte_size, duration_seconds, created_at, 'complete' FROM record_audio_v3;
DROP TABLE record_audio_v3;
CREATE INDEX audio_record ON record_audio(record_id, created_at, id);
CREATE TABLE audio_chunks (
  audio_id TEXT NOT NULL REFERENCES record_audio(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL CHECK (sequence >= 0),
  storage_key TEXT NOT NULL UNIQUE,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  digest TEXT NOT NULL,
  PRIMARY KEY(audio_id, sequence)
);
CREATE TRIGGER record_audio_deleted AFTER DELETE ON record_audio BEGIN
  INSERT OR IGNORE INTO audio_garbage(storage_key) VALUES (OLD.storage_key);
END;
CREATE TRIGGER audio_chunk_deleted AFTER DELETE ON audio_chunks BEGIN
  INSERT OR IGNORE INTO audio_garbage(storage_key) VALUES (OLD.storage_key);
END;
