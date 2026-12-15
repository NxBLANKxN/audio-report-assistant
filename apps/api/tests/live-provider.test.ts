import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { openLiveWorker, type LiveWorker } from "../src/modules/transcription/live-provider";

const root = fileURLToPath(new URL("../../../", import.meta.url)), testRoot = join(root, "test-results");
const pythonPath = join(root, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
let directory: string, worker: LiveWorker | undefined;
beforeEach(() => { directory = join(testRoot, `live-protocol-${crypto.randomUUID()}`); mkdirSync(directory, { recursive: true }); worker = undefined; });
afterEach(async () => {
  await worker?.close();
  if (!resolve(directory).startsWith(resolve(testRoot) + sep)) throw new Error("Unsafe cleanup");
  rmSync(directory, { recursive: true, force: true });
});
function fixture(source: string, signal = new AbortController().signal, timeoutMinutes = 1) {
  const workerPath = join(directory, "worker.py"); writeFileSync(workerPath, source);
  return openLiveWorker({ pythonPath, workerPath, modelPath: directory, dllDirectory: "", timeoutMinutes }, signal);
}
const start = "import json,sys\njson.loads(sys.stdin.buffer.readline())\nprint(json.dumps({'type':'ready'}),flush=True)\n";
test.skipIf(!existsSync(pythonPath))("resident worker 初始化一次並依序處理多個 PCM 請求", async () => {
  worker = await fixture(start + `for _ in range(2):
 request=json.loads(sys.stdin.buffer.readline())
 print(json.dumps({'type':'result','samples':0,'confirmed':[],'provisional':[]}),flush=True)
sys.stdin.buffer.readline()
`);
  expect((await worker.append("", false)).confirmed).toEqual([]);
  expect((await worker.append("", true)).samples).toBe(0);
});
test.skipIf(!existsSync(pythonPath))("非法 ready 不允許進入可用狀態", async () => {
  await expect(fixture("print('{}',flush=True)")).rejects.toThrow();
});
test.skipIf(!existsSync(pythonPath))("無效區段時間戳記會拒絕並清理 worker", async () => {
  worker = await fixture(start + "sys.stdin.buffer.readline()\nprint(json.dumps({'type':'result','samples':0,'confirmed':[{'startSeconds':2,'endSeconds':1,'text':'x'}],'provisional':[]}),flush=True)\nsys.stdin.buffer.readline()");
  let failure: unknown;
  try { await worker.append("", false); } catch (error) { failure = error; }
  expect(failure).toMatchObject({ name: "ZodError" });
});
test.skipIf(!existsSync(pythonPath))("尚未回覆便異常退出不視為成功", async () => {
  worker = await fixture(start + "sys.stdin.buffer.readline()\nsys.exit(2)");
  await expect(worker.append("", true)).rejects.toThrow();
});
test.skipIf(!existsSync(pythonPath))("取消會終止準備中與推論中的 worker", async () => {
  const preparing = new AbortController();
  const loading = fixture("import time;time.sleep(20)", preparing.signal);
  setTimeout(() => preparing.abort(), 80);
  await expect(loading).rejects.toThrow();
  const active = new AbortController();
  worker = await fixture(start + "import time;time.sleep(20)", active.signal);
  const request = worker.append("", false); setTimeout(() => active.abort(), 80);
  await expect(request).rejects.toThrow();
});
test.skipIf(!existsSync(pythonPath))("初始化與已回傳 final 卻不退出的程序均受逾時保護", async () => {
  await expect(fixture("import time;time.sleep(20)", undefined, 0.002)).rejects.toThrow("timeout");
  worker = await fixture(start + "sys.stdin.buffer.readline()\nprint(json.dumps({'type':'result','samples':0,'confirmed':[],'provisional':[]}),flush=True)\nimport time;time.sleep(20)", undefined, 0.002);
  await expect(worker.append("", true)).rejects.toThrow("timeout");
});
