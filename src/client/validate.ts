/**
 * 受け取った JSON が、決めた形どおりかを確かめる小さな部品。
 *
 * 使い方：
 *   const isUser = shape<User>({ name: str, age: num });
 *   if (isUser(data)) { data.name ... }   // ここでは data は User として扱える
 *
 * 余分な項目は無視する。決めた項目の型が1つでも違えば false。
 */

export type Check<T> = (v: unknown) => v is T;

export const str: Check<string> = (v): v is string => typeof v === "string";
export const bool: Check<boolean> = (v): v is boolean => typeof v === "boolean";
export const num: Check<number> = (v): v is number => typeof v === "number" && Number.isFinite(v);

export function nullable<T>(check: Check<T>): Check<T | null> {
  return (v): v is T | null => v === null || check(v);
}

export function arrayOf<T>(check: Check<T>): Check<T[]> {
  return (v): v is T[] => Array.isArray(v) && v.every((x) => check(x));
}

export function oneOf<const T extends string>(...values: readonly T[]): Check<T> {
  return (v): v is T => typeof v === "string" && (values as readonly string[]).includes(v);
}

export function shape<T>(fields: { [K in keyof T]-?: Check<T[K]> }): Check<T> {
  return (v): v is T => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
    const record = v as Record<string, unknown>;
    return Object.entries(fields).every(([key, check]) => (check as Check<unknown>)(record[key]));
  };
}
