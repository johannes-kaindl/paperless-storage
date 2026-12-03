import { Plugin } from "obsidian";
import { mountPaperlessStorage, type PaperlessStorageController } from "../vendor/kit-app/paperless-storage";

/** Alles Fachliche liegt im Kit (`obsidian-kit` `src/apps/paperless-storage/`, vendort unter `src/vendor/kit-app/`); dieses Plugin ruft nur den Einstieg. */
export default class PaperlessStoragePlugin extends Plugin {
  /** Zustand und Ablaeufe; der GUI-Smoke und die README-Bilder lesen sie ueber `app.plugins.plugins["paperless-storage"].controller`. */
  controller!: PaperlessStorageController;

  async onload(): Promise<void> {
    this.controller = await mountPaperlessStorage(this);
  }
}
