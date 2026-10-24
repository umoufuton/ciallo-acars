import { useMemo } from 'react';
import { usePreferencesStore, type AppLanguage } from '@/stores/preferences';
import { enUS } from './locales/en-US';
import { zhCN } from './locales/zh-CN';
import type { AppLocaleMessages } from './locales/types';

export type SupportedLocale = AppLanguage;

export const defaultLocale: SupportedLocale = 'zh-CN';

export const localeMessages: Record<SupportedLocale, AppLocaleMessages> = {
  'zh-CN': zhCN,
  'en-US': enUS,
};

export const localeOptions: Array<{ value: SupportedLocale; labelKey: keyof typeof zhCN.language.options }> = [
  { value: 'zh-CN', labelKey: 'zhCN' },
  { value: 'en-US', labelKey: 'enUS' },
];

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return value === 'zh-CN' || value === 'en-US';
}

export function formatCopy(
  template: string,
  values: Record<string, string | number | null | undefined>,
) {
  return template.replace(/\{(\w+)\}/g, (match, key) => {
    const value = values[key];
    return value === null || value === undefined ? match : String(value);
  });
}

export function useI18n() {
  const locale = usePreferencesStore((state) => state.language);

  return useMemo(
    () => ({
      locale,
      copy: localeMessages[locale] ?? localeMessages[defaultLocale],
      format: formatCopy,
    }),
    [locale],
  );
}
