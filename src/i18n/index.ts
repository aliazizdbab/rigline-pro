/**
 * RigLine Pro — Bilingual i18n Engine (English LTR / Arabic RTL)
 */

import type { Language, OperationType, TourType, WorkspaceRole } from '../types/domain';
import { ar } from './ar';
import { en, type TranslationKey } from './en';

export { ar, en };
export type { TranslationKey };

export type TranslationVars = Record<string, string | number>;

const DICTIONARIES: Record<Language, Record<TranslationKey, string>> = {
  en,
  ar,
};

/**
 * Returns the text layout direction for the given interface or report language.
 */
export function getDirection(lang: Language): 'rtl' | 'ltr' {
  return lang === 'ar' ? 'rtl' : 'ltr';
}

/**
 * Translates a typed key for the given language, replacing `{{var}}` placeholders.
 */
export function t(
  lang: Language,
  key: TranslationKey,
  vars?: TranslationVars,
): string {
  const dict = DICTIONARIES[lang] ?? DICTIONARIES.en;
  let template = dict[key] ?? DICTIONARIES.en[key] ?? String(key);

  if (vars) {
    for (const [varName, value] of Object.entries(vars)) {
      template = template.replaceAll(`{{${varName}}}`, String(value));
    }
  }

  return template;
}

/**
 * Creates a bound translator function for a fixed language.
 */
export function createTranslator(lang: Language) {
  return (key: TranslationKey, vars?: TranslationVars): string => t(lang, key, vars);
}

/**
 * Synchronizes `document.documentElement` `dir` and `lang` attributes in browser environments.
 */
export function applyDocumentDirection(lang: Language): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dir = getDirection(lang);
  document.documentElement.lang = lang;
}

/**
 * Convenience domain-label helpers.
 */
export function getOperationTypeLabel(lang: Language, type: OperationType): string {
  const key = `operations.type.${type}` as TranslationKey;
  return t(lang, key);
}

export function getRoleLabel(lang: Language, role: WorkspaceRole): string {
  const key = `team.role.${role}` as TranslationKey;
  return t(lang, key);
}

export function getTourLabel(lang: Language, tour: TourType): string {
  return t(lang, tour === 'night' ? 'common.nightTour' : 'common.dayTour');
}

/**
 * Formats an ISO timestamp cleanly according to the selected language while keeping Latin numerals
 * readable for field engineers.
 */
export function formatTimestamp(isoString: string, lang: Language): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  try {
    const locale = lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB';
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function formatDateOnly(isoString: string, lang: Language): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  try {
    const locale = lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB';
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}
