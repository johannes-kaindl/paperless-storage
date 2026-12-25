import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findVendoredCss, missingKitCss } from "./vendor/kit/kit-css";
import { runCli } from "./vendor/kit/obsidian-mock";
import PaperlessStoragePlugin from "../src/obsidian/main";

function app() {
  const secrets = new Map<string, string>();
  const registered: string[] = [];
  // `list` ohne `data.json`: Der Startschutz der Einstellungen (ab obsidian-kit 0.171.0) wartet sonst auf eine lesbare Datei.
  const adapter = { list: () => Promise.resolve({ files: [], folders: [] }) };
  return {
    registered,
    app: {
      workspace: { onLayoutReady: () => undefined, rootSplit: { doc: {} }, on: () => ({}) },
      vault: { adapter, configDir: ".obsidian", getFiles: () => [], getFolderByPath: () => null, getAllFolders: () => [], on: () => ({}) },
      secretStorage: { getSecret: (id: string) => secrets.get(id) ?? null, setSecret: (id: string, v: string) => void secrets.set(id, v), listSecrets: () => [...secrets.keys()] },
      embedRegistry: { registerExtension: (ext: string) => void registered.push(ext), unregisterExtension: () => undefined },
    },
  };
}

describe("PaperlessStoragePlugin (Verdrahtung)", () => {
  it("mounts the kit app on load: embed, commands, setting tab, controller", async () => {
    const host = app();
    const plugin = new PaperlessStoragePlugin(host.app as never, { id: "paperless-storage", name: "Paperless Storage", version: "0.0.0" } as never);
    await plugin.onload();
    expect((plugin as unknown as { commands: { id: string }[] }).commands.map((c) => c.id)).toEqual(["clear-cache", "sync-titles", "insert-document", "fetch-text-note", "offload-document", "file-versions"]);
    expect((plugin as unknown as { settingTabs: unknown[] }).settingTabs).toHaveLength(1);
    expect(host.registered).toEqual(["paperless"]);
    expect(plugin.controller.settings.cacheFolder).toBe("_paperless-storage/");
    (plugin as unknown as { registered: (() => unknown)[] }).registered.forEach((cb) => cb());
  });

  it("registers the CLI commands of the kit app", async () => {
    const plugin = new PaperlessStoragePlugin(app().app as never, { id: "paperless-storage", name: "Paperless Storage", version: "0.0.0" } as never);
    await plugin.onload();
    expect(plugin.controller.cli?.defects).toEqual([]);
    expect(plugin.controller.cli?.commands).toEqual(["status", "search", "sync-titles", "create-stub", "clear-cache"].map((name) => `paperless-storage:${name}`));
    const status = JSON.parse(await runCli(plugin, "paperless-storage:status", { format: "json" })) as { ok: boolean; data: { state: Record<string, unknown> } };
    expect(status.ok).toBe(true);
    expect(status.data.state).toMatchObject({ configured: false, cache_folder: "_paperless-storage", stubs: 0, cached_pdfs: 0 });
    (plugin as unknown as { registered: (() => unknown)[] }).registered.forEach((cb) => cb());
  });

  it("styles.css carries every vendored kit stylesheet constant", () => {
    expect(findVendoredCss("src/vendor").map((v) => v.name)).toContain("STATUS_INDICATOR_CSS");
    expect(missingKitCss("src/vendor", readFileSync("styles.css", "utf8"))).toEqual([]);
  });
});
