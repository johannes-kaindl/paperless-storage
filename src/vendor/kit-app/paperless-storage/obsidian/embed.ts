// vendored from obsidian-kit@0.137.0, src/apps/paperless-storage/obsidian/embed.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// `![[x.paperless]]`-Einbettungen: duenner Adapter um denselben renderStub()-Kern wie die FileView. Registrierung und
// Feature-Detection der inoffiziellen embedRegistry traegt das Kit (`file-embed`).

import { MarkdownRenderChild, type TFile } from "obsidian";
import { registerFileEmbed, type FileEmbedComponent } from "../../../kit-obsidian/file-embed";
import { applyEmbedHeight, renderStub, type RenderDeps } from "./render-core";

class PaperlessEmbed extends MarkdownRenderChild implements FileEmbedComponent {
  constructor(
    containerEl: HTMLElement,
    private readonly deps: RenderDeps,
    private readonly file: TFile,
  ) {
    super(containerEl);
  }

  loadFile(): void {
    // Nur Embeds bekommen die Hoehen-Erzwingung (Befund 1, Gesamt-Review Phase 2) — die
    // FileView (file-view.ts) ruft renderStub() ohne applyEmbedHeight() auf, damit die
    // Einstellung nicht die ganze Pane auf Embed-Hoehe zwingt.
    applyEmbedHeight(this.containerEl, this.deps.settings(), this);
    void renderStub(this.deps, this.file, this.containerEl, this);
  }
}

/**
 * Registriert die Endung. Gibt eine Abmeldefunktion zurueck, oder `null`, wenn die
 * Registry fehlt oder die Endung bereits belegt ist.
 */
export function registerPaperlessEmbed(deps: RenderDeps): (() => void) | null {
  const result = registerFileEmbed(deps.app, "paperless", (ctx, file) => new PaperlessEmbed(ctx.containerEl, deps, file));
  if (result.ok) return result.unregister;
  console.warn(
    result.reason === "taken"
      ? "[paperless-storage] extension 'paperless' already registered."
      : "[paperless-storage] embedRegistry unavailable — ![[…]] embeds disabled.",
  );
  return null;
}
