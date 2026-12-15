import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { PythonTranscriptionProvider } from "../src/modules/transcription/provider";
import type { TranscriptionInput } from "../src/modules/transcription/contracts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const testRoot = join(root, "test-results");
const pythonPath = join(root, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
let directory: string;
beforeEach(() => { directory = join(testRoot, `protocol-${crypto.randomUUID()}`); mkdirSync(directory, { recursive: true }); writeFileSync(join(directory, "model.bin"), "test marker, not real weights"); });
afterEach(() => { if (!resolve(directory).startsWith(resolve(testRoot) + sep)) throw new Error("Unsafe test cleanup"); rmSync(directory, { recursive: true, force: true }); });
function fixture(source: string, timeoutMinutes = 1) {
  const workerPath = join(directory, "worker.py"); writeFileSync(workerPath, source);
  return new PythonTranscriptionProvider({ pythonPath, workerPath, modelPath: directory, dllDirectory: "", timeoutMinutes });
}
function input(signal = new AbortController().signal): TranscriptionInput {
  return { clips: [{ id: crypto.randomUUID(), name: "測試.wav", storageKey: `${crypto.randomUUID()}.audio`, revision: 1, durationSeconds: 10, path: join(directory, "not-read-by-fake-worker.wav") }], language: "zh", signal, onProgress: () => {} };
}

test.skipIf(!existsSync(pythonPath))("JSONL worker 依序傳遞參數、進度、UTF-8 區段及完成事件", async () => {
  const provider = fixture(`import json,sys
sys.stdout.reconfigure(encoding='utf-8')
request=json.loads(sys.stdin.buffer.readline())
assert request['language']=='zh'
clip=request['clips'][0]
print(json.dumps({'type':'progress','progress':0.5}),flush=True)
print(json.dumps({'type':'segment','segment':{'audioId':clip['id'],'audioName':clip['name'],'startSeconds':0,'endSeconds':5,'text':'测试 English','speaker':None}},ensure_ascii=False),flush=True)
print(json.dumps({'type':'done','language':'zh'}),flush=True)
`);
  const request = input(), progress: number[] = []; request.onProgress = value => progress.push(value);
  const result = await provider.transcribe(request);
  expect(progress).toEqual([0.5]); expect(result.text).toBe("测试 English"); expect(result.segments[0].audioId).toBe(request.clips[0].id);
});

test.skipIf(!existsSync(pythonPath))("未送出 done、非法事件或異常結束不視為成功", async () => {
  for (const source of ["print('{}',flush=True)", "print('{\"type\":\"progress\",\"progress\":0.1}',flush=True)", "import sys;sys.exit(2)"]) {
    await expect(fixture(source).transcribe(input())).rejects.toThrow();
  }
});

test.skipIf(!existsSync(pythonPath))("取消會終止 worker，而不是等待原工作完成", async () => {
  const controller = new AbortController();
  const provider = fixture("import time;time.sleep(20)");
  const result = provider.transcribe(input(controller.signal));
  setTimeout(() => controller.abort(), 80);
  await expect(result).rejects.toThrow("cancelled");
});

test.skipIf(!existsSync(pythonPath))("worker 逾時會終止並回報可理解錯誤", async () => {
  await expect(fixture("import time;time.sleep(20)", 0.002).transcribe(input())).rejects.toThrow("超過設定時間");
});
