import { expect, test } from "bun:test";
import { toTraditional } from "../src/modules/transcription/traditional";

test("實際 OpenCC 將簡體轉為繁體，保留英文與數字", () => {
  expect(toTraditional("汉语测试 Hello GPU 123")).toBe("漢語測試 Hello GPU 123");
  expect(toTraditional("录音与报告")).toBe("錄音與報告");
});

test("繁體文字可重複轉換，時間戳記及換行不被改寫", () => {
  const text = "[00:00:01–00:00:05] 錄音與報告\nHello API 192";
  expect(toTraditional(text)).toBe(text);
  expect(toTraditional(toTraditional("学习中文"))).toBe("學習中文");
});
