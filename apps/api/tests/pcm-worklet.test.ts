import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

type Processor = { port: { onmessage: (event: { data: string }) => void }; process: (input: Float32Array[][]) => boolean };
function processor(rate: number) {
  const messages: Array<{ type: string; pcm: ArrayBuffer }> = [];
  let Constructor!: new () => Processor;
  class Base { port = { onmessage: (_event: unknown) => {}, postMessage: (value: { type: string; pcm: ArrayBuffer }) => { messages.push(value); } }; }
  runInNewContext(readFileSync(new URL("../../web/public/audio-worklet.js", import.meta.url), "utf8"), {
    AudioWorkletProcessor: Base, sampleRate: rate, registerProcessor: (_name: string, constructor: typeof Constructor) => { Constructor = constructor; },
  });
  const node = new Constructor();
  return { node, messages, command: (data: string) => node.port.onmessage({ data }), feed: (count: number, value: number) => {
    for (let offset = 0; offset < count; offset += 128) node.process([[new Float32Array(Math.min(128, count - offset)).fill(value)]]);
  } };
}
test("48 kHz 串流轉 16 kHz PCM，五秒區塊與尾段連續且保留振幅", () => {
  const p = processor(48000); p.command("start"); p.feed(48000 * 5.5, 0.25); p.command("stop");
  expect(p.messages.map(item => item.type)).toEqual(["chunk", "stopped"]);
  expect(p.messages.map(item => item.pcm.byteLength)).toEqual([160000, 16000]);
  expect(new Int16Array(p.messages[0].pcm).every(value => value === 8192)).toBe(true);
});
test("44.1 kHz 非整數重採樣跨 frame 保持樣本數，不補入錄音前後聲音", () => {
  const p = processor(44100); p.feed(44100, 1); p.command("start"); p.feed(44100 * 2, -0.5); p.command("stop"); p.feed(44100, 1);
  expect(p.messages).toHaveLength(1);
  expect(Math.abs(p.messages[0].pcm.byteLength / 2 - 32000)).toBeLessThanOrEqual(1);
  expect(new Int16Array(p.messages[0].pcm).every(value => value === -16384)).toBe(true);
});
test("停止後再開始重設重採樣與分塊狀態；樣本超幅會裁切", () => {
  const p = processor(16000); p.command("start"); p.feed(80, 2); p.command("stop");
  p.command("start"); p.feed(160, -2); p.command("stop");
  expect(p.messages.map(item => item.pcm.byteLength)).toEqual([160, 320]);
  expect(new Int16Array(p.messages[0].pcm).every(value => value === 32767)).toBe(true);
  expect(new Int16Array(p.messages[1].pcm).every(value => value === -32768)).toBe(true);
});
