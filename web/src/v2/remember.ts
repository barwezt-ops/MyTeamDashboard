// The owner's last filters, columns and sort, kept in this browser.
import { useState } from "react";

const prefix = "dashboard-view-";

export function useRemembered<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(prefix + key);
      return stored ? (JSON.parse(stored) as T) : initial;
    } catch {
      return initial;
    }
  });
  const save = (next: T) => {
    setValue(next);
    localStorage.setItem(prefix + key, JSON.stringify(next));
  };
  return [value, save] as const;
}

/**
 * The chosen cycle. The current one is stored as empty, so it moves on by
 * itself on the 21st.
 */
export function useCycleParam(key: string, asked: string | null) {
  const [stored, store] = useRemembered(key + "-cycle", "");
  return [asked ?? (stored || null), store] as const;
}
