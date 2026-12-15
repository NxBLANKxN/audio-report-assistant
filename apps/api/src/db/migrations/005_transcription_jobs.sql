ALTER TABLE transcription_records ADD COLUMN transcript_segments_json TEXT NOT NULL DEFAULT '[]';
CREATE TABLE transcription_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  record_id TEXT NOT NULL REFERENCES transcription_records(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  progress REAL NOT NULL DEFAULT 0 CHECK(progress >= 0 AND progress <= 1),
  language TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  raw_result_json TEXT,
  result_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE UNIQUE INDEX transcription_active ON transcription_jobs(record_id) WHERE status IN ('queued', 'running');
CREATE INDEX transcription_owner ON transcription_jobs(user_id, record_id, created_at);
-- The service applying a source change also increments record revision. Clear
-- structured timestamps in that transaction rather than retaining stale links.
CREATE TRIGGER transcript_audio_insert AFTER INSERT ON record_audio WHEN NEW.status = 'complete' BEGIN
  UPDATE transcription_records SET transcript_segments_json = '[]' WHERE id = NEW.record_id;
END;
CREATE TRIGGER transcript_audio_delete AFTER DELETE ON record_audio WHEN OLD.status = 'complete' BEGIN
  UPDATE transcription_records SET transcript_segments_json = '[]' WHERE id = OLD.record_id;
END;
CREATE TRIGGER transcript_audio_complete AFTER UPDATE OF status ON record_audio WHEN NEW.status = 'complete' AND OLD.status != 'complete' BEGIN
  UPDATE transcription_records SET transcript_segments_json = '[]' WHERE id = NEW.record_id;
END;
