import { afterEach, beforeEach, expect, test } from "bun:test";
import { createSegmentPlayback, type PlaybackState } from "../../web/src/features/records/segment-playback";

class FakeAudio extends EventTarget {
  src = ""; currentTime = 0; duration = 60; readyState = 0; paused = true;
  loads = 0; plays = 0;
  playResult: () => Promise<void> = () => Promise.resolve();
  load() { this.loads++; this.readyState = 0; this.currentTime = 0; }
  play() { this.plays++; this.paused = false; this.dispatchEvent(new Event("play")); return this.playResult(); }
  pause() { const wasPaused = this.paused; this.paused = true; if (!wasPaused) this.dispatchEvent(new Event("pause")); }
  removeAttribute() { this.src = ""; }
  metadata() { this.readyState = 1; this.dispatchEvent(new Event("loadedmetadata")); }
}
let audio: FakeAudio, state: PlaybackState, errors: string[], playback: ReturnType<typeof createSegmentPlayback>;
const first = { key: "first", src: "/audio/a", startSeconds: 10.25, endSeconds: 15.5 };
beforeEach(() => {
  audio = new FakeAudio(); errors = []; state = { key: null, playing: false };
  playback = createSegmentPlayback(audio as unknown as HTMLAudioElement, next => { state = next; }, message => errors.push(message));
});
afterEach(() => playback.dispose());

test("等待音檔資訊後定位起點，於區段結尾停止", () => {
  playback.toggle(first);
  expect(audio.src).toBe(first.src); expect(audio.plays).toBe(0);
  audio.metadata(); expect(audio.currentTime).toBe(10.25); expect(audio.plays).toBe(1);
  audio.currentTime = 15.7; audio.dispatchEvent(new Event("timeupdate"));
  expect(audio.paused).toBe(true); expect(audio.currentTime).toBe(15.5); expect(state.playing).toBe(false);
  playback.toggle(first); expect(audio.currentTime).toBe(10.25);
});

test("暫停後從原位置繼續，同音檔切換區段不重新下載", () => {
  playback.toggle(first); audio.metadata(); audio.currentTime = 12;
  playback.toggle(first); expect(audio.paused).toBe(true);
  playback.toggle(first); expect(audio.currentTime).toBe(12);
  playback.toggle({ ...first, key: "second", startSeconds: 20, endSeconds: 25 });
  expect(audio.currentTime).toBe(20); expect(audio.loads).toBe(1); expect(state.key).toBe("second");
});

test("切換音檔、取消尚未載入的區段及清理後不再自動播放", () => {
  playback.toggle(first);
  playback.toggle({ key: "second", src: "/audio/b", startSeconds: 30, endSeconds: 40 });
  audio.metadata(); expect(audio.src).toBe("/audio/b"); expect(audio.currentTime).toBe(30);
  playback.stop(); expect(state.key).toBeNull(); expect(audio.paused).toBe(true);
  playback.toggle(first); playback.stop(); const plays = audio.plays;
  audio.metadata(); expect(audio.plays).toBe(plays);
  playback.dispose(); audio.dispatchEvent(new Event("error")); expect(errors).toEqual([]);
});

test("播放被拒絕與載入失敗會顯示錯誤並停止", async () => {
  audio.playResult = () => Promise.reject(new Error("NotAllowedError"));
  playback.toggle(first); audio.metadata(); await Promise.resolve();
  expect(state.playing).toBe(false); expect(errors).toHaveLength(1);
  playback.toggle(first); audio.dispatchEvent(new Event("error"));
  expect(state.key).toBeNull(); expect(errors).toHaveLength(2);
});

test("過期播放請求失敗不會干擾新區段；外部暫停會同步狀態", async () => {
  let reject!: (error: Error) => void;
  audio.playResult = () => new Promise<void>((_, no) => { reject = no; });
  playback.toggle(first); audio.metadata();
  audio.playResult = () => Promise.resolve();
  playback.toggle({ ...first, key: "second", startSeconds: 20, endSeconds: 25 });
  reject(new Error("old request aborted")); await Promise.resolve();
  expect(errors).toEqual([]); expect(state.playing).toBe(true);
  audio.pause(); expect(state.playing).toBe(false);
});

test("無效區段不播放；音檔較預期短時回報錯誤", () => {
  playback.toggle({ ...first, endSeconds: 5 }); expect(audio.plays).toBe(0); expect(errors).toHaveLength(1);
  audio.duration = 5;
  playback.toggle(first); audio.metadata();
  expect(audio.plays).toBe(0); expect(errors).toHaveLength(2);
});

test("瀏覽器未送出 timeupdate 時仍會定期停止於區段結尾", async () => {
  playback.toggle(first); audio.metadata(); audio.currentTime = 16;
  await Bun.sleep(100);
  expect(audio.paused).toBe(true); expect(audio.currentTime).toBe(first.endSeconds);
});
