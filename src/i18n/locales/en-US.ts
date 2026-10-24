import { zhCN } from './zh-CN';
import type { AppLocaleMessages } from './types';

// English is intentionally seeded from the Chinese baseline so that the app can
// switch languages immediately while the final English copy is still curated.
// Replace values in this file as translations are approved.
export const enUS: AppLocaleMessages = {
  ...zhCN,
  language: {
    ...zhCN.language,
    options: {
      zhCN: '简体中文',
      enUS: 'English (to translate)',
    },
  },
};
