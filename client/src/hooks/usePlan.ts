import { useQuery } from "@tanstack/react-query";

export type PlanName = "free" | "starter" | "pro" | "business";

interface BillingResponse {
  subscription?: { plan?: PlanName };
}

export function usePlan() {
  const { data, isLoading } = useQuery<BillingResponse>({
    queryKey: ["/api/billing"],
  });
  const plan: PlanName = (data?.subscription?.plan as PlanName) || "free";
  return { plan, isFree: plan === "free", isLoading };
}
