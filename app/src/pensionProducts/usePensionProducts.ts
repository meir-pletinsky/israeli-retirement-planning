import { useEffect, useState } from "react";

import { getCachedPensionProducts, loadPensionProducts } from "./client";
import type { PensionProductsFile } from "./format";

export interface UsePensionProductsResult {
  data: PensionProductsFile | null;
  loading: boolean;
}

/** Loads the cached CMA pension-products catalogue once per session without blocking offline use. */
export function usePensionProducts(): UsePensionProductsResult {
  const [data, setData] = useState<PensionProductsFile | null>(() => getCachedPensionProducts());
  const [loading, setLoading] = useState<boolean>(() => getCachedPensionProducts() === null);

  useEffect(() => {
    if (data !== null) return;
    let active = true;
    loadPensionProducts().then((loaded) => {
      if (!active) return;
      setData(loaded);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [data]);

  return { data, loading };
}
