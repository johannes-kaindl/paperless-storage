import { describe, expect, it, vi } from "vitest";
import type { RequestUrlResponse } from "obsidian";
import { BINARY_TIMEOUT_MS, obsidianTransport, TEXT_TIMEOUT_MS } from "../../src/obsidian/http";
import { PaperlessHttpError } from "../../src/core/errors";

const spec = { url: "https://p/api/documents/1/", headers: { Authorization: "Token geheim-123" } };
const answer = (status: number, text: string) => () =>
  Promise.resolve({ status, headers: {}, text, arrayBuffer: new ArrayBuffer(3) } as unknown as RequestUrlResponse);

/** Zeitgeber, die sofort ablaufen und die verlangte Frist festhalten. */
function sofort() {
  const fristen: number[] = [];
  const timers = {
    setTimeout: (fn: () => void, ms: number) => { fristen.push(ms); queueMicrotask(fn); return 1; },
    clearTimeout: () => undefined,
  };
  return { fristen, timers: timers as never };
}

describe("obsidianTransport", () => {
  it("liefert Text und Bytes bei 2xx", async () => {
    const t = obsidianTransport({ request: answer(200, "ok") as never });
    expect(await t.text(spec)).toBe("ok");
    expect((await t.binary(spec)).byteLength).toBe(3);
  });

  it("wirft PaperlessHttpError mit Status und Rohbody bei 4xx", async () => {
    const t = obsidianTransport({ request: answer(401, "nein") as never });
    await expect(t.text(spec)).rejects.toBeInstanceOf(PaperlessHttpError);
    await expect(t.binary(spec)).rejects.toMatchObject({ status: 401 });
  });

  it("bricht eine Anfrage ohne Antwort nach der Frist ab, statt fuer immer zu warten", async () => {
    const { fristen, timers } = sofort();
    const haengt = vi.fn(() => new Promise<RequestUrlResponse>(() => undefined));
    const t = obsidianTransport({ request: haengt as never, timers });
    await expect(t.text(spec)).rejects.toThrow(/no answer within/);
    await expect(t.binary(spec)).rejects.toThrow(/no answer within/);
    expect(fristen).toEqual([TEXT_TIMEOUT_MS, BINARY_TIMEOUT_MS]);
  });
});
