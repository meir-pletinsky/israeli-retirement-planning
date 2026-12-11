import type { SupportedLanguage } from "../../i18n";
import rawCatalog from "./catalog.json";
import type { DeckManifest, PresentationCatalog, PresentationModuleMeta } from "./types";

const DEFAULT_PRESENTATIONS_CDN_BASE_URL = "https://demos.gimlai.app/presentations";

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export const PRESENTATIONS_CDN_BASE_URL = stripTrailingSlash(
  (import.meta.env.VITE_PRESENTATIONS_CDN_URL as string | undefined)?.trim() ||
    DEFAULT_PRESENTATIONS_CDN_BASE_URL,
);

export const PRESENTATIONS_CATALOG = rawCatalog as PresentationCatalog;

export const PRESENTATION_MODULES: readonly PresentationModuleMeta[] = [...PRESENTATIONS_CATALOG.modules].sort(
  (a, b) => a.order - b.order,
);

export function presentationAssetUrl(relativePath: string, baseUrl = PRESENTATIONS_CDN_BASE_URL): string {
  const cleanPath = relativePath.replace(/^\/+/, "");
  return `${stripTrailingSlash(baseUrl)}/${cleanPath}`;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

type ManifestModule = { default: DeckManifest };
type ManifestLoader = () => Promise<ManifestModule>;

const manifestLoaders = import.meta.glob<ManifestModule>("./manifests/*.json");

function manifestKey(moduleId: string, language: SupportedLanguage): string {
  return `./manifests/${moduleId}.${language}.json`;
}

export function hasDeckManifest(
  moduleId: string,
  language: SupportedLanguage,
  loaders: Record<string, ManifestLoader> = manifestLoaders,
): boolean {
  return Boolean(loaders[manifestKey(moduleId, language)]);
}

export async function loadDeckManifest(
  moduleId: string,
  language: SupportedLanguage,
  loaders: Record<string, ManifestLoader> = manifestLoaders,
): Promise<DeckManifest | null> {
  const loader = loaders[manifestKey(moduleId, language)];
  if (!loader) return null;
  const loaded = await loader();
  return loaded.default;
}
