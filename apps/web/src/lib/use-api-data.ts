"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorText, isEndpointMissing } from "./api";

interface State<T> {
  scope: string | null;
  data: T | undefined;
  error: string | null;
  missing: boolean;
}

/**
 * Basit veri yükleme hook'u (yalnızca GET niteliğindeki çağrılar için!).
 * - `scope` (ör. companyId) değişince veri sıfırlanır.
 * - `version` değişince (ör. bir işlem sonrası) eski veri gösterilirken arka planda yenilenir.
 * - `pollMs` verilirse canlı güncelleme için periyodik yenilenir (AI çağrısı DEĞİL).
 * - Backend uç henüz yoksa (`missing`) periyodik yenileme durur.
 */
export function useApiData<T>(
  scope: string | null,
  loader: () => Promise<T>,
  options: { version?: number; pollMs?: number } = {},
) {
  const { version = 0, pollMs } = options;
  const [state, setState] = useState<State<T>>({ scope: null, data: undefined, error: null, missing: false });
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);

  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    let timer: number | undefined;
    const run = () => {
      loaderRef.current().then(
        (data) => {
          if (!cancelled) setState({ scope, data, error: null, missing: false });
        },
        (e) => {
          if (cancelled) return;
          const missing = isEndpointMissing(e);
          if (missing && timer) {
            window.clearInterval(timer);
            timer = undefined;
          }
          setState((prev) => ({
            scope,
            data: prev.scope === scope ? prev.data : undefined,
            error: errorText(e),
            missing,
          }));
        },
      );
    };
    run();
    if (pollMs) timer = window.setInterval(run, pollMs);
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [scope, version, tick, pollMs]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const sameScope = scope !== null && state.scope === scope;

  return {
    data: sameScope ? state.data : undefined,
    error: sameScope ? state.error : null,
    /** Backend bu ucu henüz sunmuyor */
    missing: sameScope && state.missing,
    loading: scope !== null && !sameScope,
    reload,
  };
}
