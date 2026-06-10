import type { zhCN } from './zh-CN';

type WidenLocale<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T extends object
        ? { [K in keyof T]: WidenLocale<T[K]> }
        : T;

export type AppLocaleMessages = WidenLocale<typeof zhCN>;
