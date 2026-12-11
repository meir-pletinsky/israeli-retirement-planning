import type { SupportedLanguage } from "../../i18n";

export type LocalizedText = Record<SupportedLanguage, string>;

export interface PresentationModuleMeta {
  id: string;
  order: number;
  optional?: boolean;
  title: LocalizedText;
  summary: LocalizedText;
  slideCount: number;
  availableLanguages: SupportedLanguage[];
  durationByLanguage?: Partial<Record<SupportedLanguage, number>>;
}

export interface PresentationCatalog {
  schemaVersion: number;
  modules: PresentationModuleMeta[];
}

export interface SlideEntry {
  index: number;
  title: string;
  image: string;
  audio: string | null;
  durationSec: number;
  transcript: string;
}

export interface DeckManifest {
  schemaVersion: number;
  moduleId: string;
  language: SupportedLanguage;
  title: string;
  voice: string;
  generatedAt: string;
  slideWidth: number;
  slideHeight: number;
  totalDurationSec: number;
  pptx?: string;
  pptxFileName?: string;
  slides: SlideEntry[];
}
