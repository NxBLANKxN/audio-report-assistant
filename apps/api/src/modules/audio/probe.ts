import { AppError } from "../../errors";

export type AudioInfo = { mimeType: string; durationSeconds: number };
const allowedInputs = ["-v", "error", "-protocol_whitelist", "file", "-format_whitelist", "wav,mp3,flac,ogg,mov,matroska,webm,aac"];

async function runProbe(executable: string, args: string[], consume: (text: string) => void) {
  let child;
  try { child = Bun.spawn([executable, ...allowedInputs, ...args], { stdin: "ignore", stdout: "pipe", stderr: "ignore", windowsHide: true }); }
  catch { throw new AppError("SERVICE_UNAVAILABLE", "無法啟動 ffprobe，請確認 FFmpeg 已安裝並設定 PATH 或 FFPROBE_PATH。"); }
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, 120_000);
  try {
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      consume(decoder.decode(value, { stream: true }));
    }
    consume(decoder.decode());
    if (await child.exited !== 0 || timedOut) throw new Error("Probe failed");
  } finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); await child.exited; }
}

/** Write seekable WebM with duration/cues; recording chunks often omit them. */
export async function normalizeWebm(input: string, output: string, executable = "ffmpeg") {
  let child;
  try { child = Bun.spawn([executable, "-v", "error", "-nostdin", "-y", "-protocol_whitelist", "file", "-format_whitelist", "matroska,webm", "-i", input, "-map", "0:a", "-c:a", "copy", "-f", "webm", output], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true }); }
  catch { throw new AppError("SERVICE_UNAVAILABLE", "無法啟動 ffmpeg，請確認 FFmpeg 已安裝或設定 FFMPEG_PATH。"); }
  const timer = setTimeout(() => child.kill(), 300_000);
  try { if (await child.exited !== 0) throw new AppError("BAD_REQUEST", "音檔無法整理為可播放格式，已收到的區塊仍保留，可重試。"); }
  finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); await child.exited; }
}

/** Probe local bytes, never names/MIME supplied by the browser. No URL playlists. */
export async function probeAudio(path: string, executable = "ffprobe"): Promise<AudioInfo> {
  try {
    let output = "";
    await runProbe(executable, ["-show_entries", "format=format_name,duration:stream=codec_type", "-of", "json", path], text => {
      output += text;
      if (output.length > 64 * 1024) throw new Error("Probe output too large");
    });
    const info = JSON.parse(output);
    const streams = info.streams as { codec_type?: string }[];
    if (!Array.isArray(streams) || !streams.some(stream => stream.codec_type === "audio") || streams.some(stream => stream.codec_type !== "audio")) throw new Error();
    const formats: Record<string, string> = { wav: "audio/wav", mp3: "audio/mpeg", flac: "audio/flac", ogg: "audio/ogg", mov: "audio/mp4", matroska: "audio/webm", aac: "audio/aac" };
    const mimeType = formats[String(info.format?.format_name).split(",")[0]];
    if (!mimeType) throw new Error();
    let durationSeconds = Number(info.format?.duration);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      // MediaRecorder WebM often omits duration. Scan packet timestamps with
      // bounded memory instead of retaining every packet in a JSON document.
      let pending = "";
      let first = Infinity;
      let last = -Infinity;
      const line = (value: string) => {
        if (!value.trim()) return;
        const [start, duration] = value.trim().split(",").map(Number);
        if (Number.isFinite(start)) {
          first = Math.min(first, start);
          last = Math.max(last, start + (Number.isFinite(duration) && duration > 0 ? duration : 0));
        }
      };
      await runProbe(executable, ["-select_streams", "a", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", path], text => {
        pending += text;
        const lines = pending.split("\n");
        pending = lines.pop()!;
        if (pending.length > 4096) throw new Error();
        lines.forEach(line);
      });
      if (pending) line(pending);
      durationSeconds = last - first;
    }
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error();
    return { mimeType, durationSeconds };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("BAD_REQUEST", "無法辨識有效的純音訊檔案，請改用 WAV、MP3、FLAC、OGG、M4A、AAC 或 WebM。");
  }
}
