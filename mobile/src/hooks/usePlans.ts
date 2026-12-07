import { useEffect, useState } from "react";

import { PREMIUM_PLANS } from "../constants/catalog";
import { apiFetch } from "../services/api";
import type { PremiumPlan } from "../types";

/** Server-driven plan catalog with the compiled constants as offline fallback. */
export function usePlans() {
  const [plans, setPlans] = useState<PremiumPlan[]>(PREMIUM_PLANS);

  useEffect(() => {
    let active = true;
    apiFetch<{ plans: PremiumPlan[] }>("/api/billing/plans")
      .then((data) => {
        if (active && data.plans?.length) setPlans(data.plans);
      })
      .catch(() => {
        // Keep local catalog when offline or before the API is configured.
      });
    return () => {
      active = false;
    };
  }, []);

  return plans;
}
