import { useCallback, useEffect, useState } from "react";

import { useAuth } from "../context/AuthContext";
import { usePlans } from "./usePlans";
import { apiFetch, getAccessToken } from "../services/api";

export type OrderStatus = "Active" | "Completed" | "Expired" | "Cancelled" | "Refunded";

export type Order = {
  id: string;
  name: string;
  detail: string;
  title: string;
  amount: number;
  currency: string;
  date: string;
  status: OrderStatus;
  category: "plus" | "boost";
  method: string;
  txn: string;
  transactionId: string;
  expiresAt?: string | null;
  planId: string;
  mock: boolean;
};

type SubscriptionRow = {
  id: string;
  plan_id: string;
  provider: string;
  checkout_id: string | null;
  status: string;
  razorpay_payment_id: string | null;
  razorpay_order_id: string | null;
  starts_at: string;
  ends_at: string | null;
  created_at: string;
  cancelled_at: string | null;
};

type BillingStatus = {
  isPlus: boolean;
  plusExpiresAt: string | null;
  subscriptions: SubscriptionRow[];
  mock: boolean;
};

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** Real purchases from the server — no demo data. Payment providers are added later. */
export function useOrders() {
  const { signedIn, apiEnabled } = useAuth();
  const plans = usePlans();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!apiEnabled || !signedIn) {
      setOrders([]);
      return;
    }
    setLoading(true);
    try {
      const token = await getAccessToken();
      if (!token) return;
      const status = await apiFetch<BillingStatus>("/api/billing/status", { token });
      const now = Date.now();
      const next = (status.subscriptions ?? []).map((subscription): Order => {
        const plan = plans.find((item) => item.id === subscription.plan_id);
        const ended = subscription.ends_at ? new Date(subscription.ends_at).getTime() < now : false;
        let state: OrderStatus = "Completed";
        if (subscription.cancelled_at) state = "Cancelled";
        else if (subscription.status === "refunded") state = "Refunded";
        else if (!ended && status.isPlus && subscription.ends_at) state = "Active";
        else if (ended) state = "Expired";

        const reference =
          subscription.razorpay_payment_id ||
          subscription.razorpay_order_id ||
          subscription.checkout_id ||
          subscription.id;

        return {
          id: `PP-${reference.slice(0, 8).toUpperCase()}`,
          name: "PagalPagal Plus",
          detail: `${plan?.label ?? subscription.plan_id} plan`,
          title: `PagalPagal Plus · ${plan?.label ?? subscription.plan_id}`,
          category: "plus" as const,
          amount: plan?.price ?? 0,
          currency: "INR",
          date: formatDate(subscription.starts_at || subscription.created_at),
          status: state,
          method:
            subscription.provider === "mock"
              ? "Mock"
              : subscription.provider === "razorpay"
                ? "Razorpay"
                : subscription.provider || "UPI",
          txn: reference,
          transactionId: reference,
          expiresAt: subscription.ends_at,
          planId: subscription.plan_id,
          mock: subscription.provider === "mock" || status.mock,
        };
      });
      setOrders(next);
    } catch {
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, [apiEnabled, signedIn, plans]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { orders, loading, refresh };
}
