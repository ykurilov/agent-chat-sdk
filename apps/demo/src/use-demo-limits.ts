import { useEffect, useState } from "react";

/** Включены ли на этом сервере лимиты расходов. Без них адреса расхода нет, и чат не должен его спрашивать. */
export function useDemoLimits(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let current = true;
    fetch("/api/health")
      .then((response) => response.json() as Promise<{ spendingLimits?: boolean }>)
      .then(({ spendingLimits }) => current && setEnabled(spendingLimits === true))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);
  return enabled;
}
