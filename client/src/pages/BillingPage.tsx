import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import {
  CreditCard, Zap, Crown, Rocket, Check, X,
  BarChart3, Calendar, Loader2, AlertCircle, ArrowRight, Plus, Coins,
  Bot, Globe, Sparkles
} from "lucide-react";
import { PLAN_CONFIGS, CREDIT_PRICE_INR, type PlanType } from "@shared/schema";

// Credits can be fractional (AI usage is billed by actual work done).
function fmtCredits(n: number): string {
  const v = Number(n) || 0;
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(2).replace(/0$/, "");
}

const TXN_META: Record<string, { label: string; icon: any }> = {
  ai_message: { label: "AI agent work", icon: Bot },
  deployment: { label: "Deployment", icon: Globe },
  topup: { label: "Credit top-up", icon: Coins },
  plan_grant: { label: "Plan credits", icon: Sparkles },
};

declare global {
  interface Window {
    Cashfree: any;
  }
}

const PLAN_ICONS: Record<string, any> = {
  free: Zap,
  starter: Rocket,
  pro: Crown,
  business: CreditCard,
};

const PLAN_COLORS: Record<string, string> = {
  free: "border-muted",
  starter: "border-blue-500/50",
  pro: "border-primary",
  business: "border-yellow-500/50",
};

export default function BillingPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState("plans");
  const [creditAmount, setCreditAmount] = useState<string>("10");
  const [showBuyCredits, setShowBuyCredits] = useState(false);

  const { data: billing, isLoading } = useQuery<any>({
    queryKey: ["/api/billing"],
    enabled: !!user,
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get("order_id");
    if (orderId) {
      verifyPayment(orderId);
      window.history.replaceState({}, "", "/billing");
    }
  }, []);

  const verifyPayment = async (orderId: string) => {
    try {
      const data = await apiRequest("POST", "/api/billing/verify", { orderId });
      if (data.status === "paid") {
        if (data.type === "credits") {
          toast({ title: "Credits Added!", description: `${data.credits} credits have been added to your account.` });
        } else {
          toast({ title: "Payment Successful!", description: `Your ${data.plan} plan is now active.` });
        }
        queryClient.invalidateQueries({ queryKey: ["/api/billing"] });
        setShowBuyCredits(false);
        setActiveTab("usage");
      } else if (data.status === "pending") {
        toast({ title: "Payment Processing", description: "Your payment is being processed. Please wait." });
      } else {
        toast({ title: "Payment Failed", description: data.message, variant: "destructive" });
      }
    } catch (err: any) {
      toast({ title: "Verification Error", description: err.message, variant: "destructive" });
    }
  };

  const upgradeMutation = useMutation({
    mutationFn: async (plan: string) => {
      return await apiRequest("POST", "/api/billing/create-order", { plan });
    },
    onSuccess: async (data) => {
      try {
        const cashfree = await (window as any).Cashfree({
          mode: data.environment === "production" ? "production" : "sandbox",
        });
        await cashfree.checkout({
          paymentSessionId: data.paymentSessionId,
          redirectTarget: "_self",
        });
      } catch (err: any) {
        toast({ title: "Payment Error", description: err.message, variant: "destructive" });
      }
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const buyCreditsMutation = useMutation({
    mutationFn: async (credits: number) => {
      return await apiRequest("POST", "/api/billing/buy-credits", { credits });
    },
    onSuccess: async (data) => {
      try {
        const cashfree = await (window as any).Cashfree({
          mode: data.environment === "production" ? "production" : "sandbox",
        });
        await cashfree.checkout({
          paymentSessionId: data.paymentSessionId,
          redirectTarget: "_self",
        });
      } catch (err: any) {
        toast({ title: "Payment Error", description: err.message, variant: "destructive" });
      }
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const currentPlan = billing?.subscription?.plan || "free";
  const creditsUsed = billing?.subscription?.creditsUsed || 0;
  const creditsTotal = billing?.subscription?.creditsTotal || 5;
  const creditsLeft = billing?.subscription?.creditsRemaining ?? Math.max(0, creditsTotal - creditsUsed);
  const usagePercent = creditsTotal > 0 ? Math.min(100, Math.round((creditsUsed / creditsTotal) * 100)) : 0;
  const breakdown: { type: string; credits: number; count: number }[] = billing?.credits?.breakdown || [];
  const transactions: any[] = billing?.credits?.transactions || [];
  const pricing = billing?.credits?.pricing;
  const cycleEnd = billing?.subscription?.billingCycleEnd 
    ? new Date(billing.subscription.billingCycleEnd).toLocaleDateString() 
    : "N/A";

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-tight" data-testid="text-billing-title">Billing & Usage</h1>
          <p className="text-sm text-muted-foreground mt-1">Manage your subscription and monitor usage</p>
        </div>
        <Button
          variant={showBuyCredits ? "secondary" : "default"}
          size="sm"
          onClick={() => setShowBuyCredits((v) => !v)}
          data-testid="button-toggle-buy-credits"
        >
          <Coins className="h-4 w-4 mr-1.5" />
          Buy Credits
        </Button>
      </div>

      <Card className="bg-gradient-to-r from-primary/10 to-primary/5 border-primary/20">
        <CardContent className="p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Badge variant="secondary" className="text-sm" data-testid="badge-current-plan">
                  {PLAN_CONFIGS[currentPlan as PlanType]?.name || "Free"} Plan
                </Badge>
                {currentPlan !== "free" && (
                  <Badge variant="outline" className="text-xs text-green-500 border-green-500/50">Active</Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground mt-2">
                <Calendar className="inline h-3.5 w-3.5 mr-1" />
                Resets on {cycleEnd}
              </p>
            </div>
            <div className="text-right">
              <p className="text-3xl sm:text-4xl font-display font-semibold tabular-nums" data-testid="text-credits-remaining">
                {fmtCredits(creditsLeft)}
              </p>
              <p className="text-sm text-muted-foreground">credits left</p>
            </div>
          </div>
          <div className="mt-4">
            <div className="flex justify-between text-xs text-muted-foreground mb-1">
              <span>{fmtCredits(creditsUsed)} used</span>
              <span>{creditsTotal} total</span>
            </div>
            <Progress value={usagePercent} className="h-2" data-testid="progress-usage" />
          </div>
          {creditsLeft <= 0 && !showBuyCredits && (
            <div className="mt-4 p-3 rounded-lg bg-destructive/10 border border-destructive/20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-destructive" />
                  <span className="text-sm font-medium">You've used all your credits</span>
                </div>
                <Button
                  size="sm"
                  onClick={() => setShowBuyCredits(true)}
                  data-testid="button-buy-more-credits"
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Buy More Credits
                </Button>
              </div>
            </div>
          )}
          {showBuyCredits && (
            <div className="mt-4 p-4 rounded-lg bg-muted/50 border border-border">
              <div className="flex items-center gap-2 mb-3">
                <Coins className="h-5 w-5 text-primary" />
                <h3 className="font-semibold text-sm">Buy More Credits</h3>
              </div>
              <p className="text-xs text-muted-foreground mb-3">
                Each credit costs &#8377;{CREDIT_PRICE_INR}. Credits are added instantly to your current billing cycle.
              </p>
              <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                <div className="flex-1 min-w-0">
                  <label className="text-xs text-muted-foreground mb-1 block">Number of credits</label>
                  <Input
                    type="number"
                    min="1"
                    max="500"
                    value={creditAmount}
                    onChange={(e) => setCreditAmount(e.target.value)}
                    placeholder="Enter credits"
                    data-testid="input-credit-amount"
                  />
                </div>
                <div className="flex items-end justify-between sm:justify-start gap-3">
                  <div className="text-left sm:text-right min-w-[80px]">
                    <p className="text-xs text-muted-foreground">Total</p>
                    <p className="text-lg font-bold">
                      &#8377;{(parseInt(creditAmount || "0") || 0) * CREDIT_PRICE_INR}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      onClick={() => {
                        const num = parseInt(creditAmount);
                        if (num < 1 || num > 500) {
                          toast({ title: "Invalid amount", description: "Enter between 1 and 500 credits", variant: "destructive" });
                          return;
                        }
                        buyCreditsMutation.mutate(num);
                      }}
                      disabled={buyCreditsMutation.isPending || !creditAmount || parseInt(creditAmount) < 1}
                      data-testid="button-confirm-buy-credits"
                    >
                      {buyCreditsMutation.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin mr-1" />
                      ) : (
                        <CreditCard className="h-4 w-4 mr-1" />
                      )}
                      Pay
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowBuyCredits(false)}
                      data-testid="button-cancel-buy-credits"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 mt-3">
                {[5, 10, 25, 50, 100].map((n) => (
                  <Button
                    key={n}
                    variant={creditAmount === String(n) ? "secondary" : "outline"}
                    size="sm"
                    className="text-xs tabular-nums"
                    onClick={() => setCreditAmount(String(n))}
                    data-testid={`button-preset-${n}`}
                  >
                    {n} cr &middot; &#8377;{n * CREDIT_PRICE_INR}
                  </Button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground mt-3">
                Tip: monthly plans include credits at a lower effective rate than top-ups.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-3" data-testid="tabs-billing">
          <TabsTrigger value="plans" data-testid="tab-plans">Plans</TabsTrigger>
          <TabsTrigger value="usage" data-testid="tab-usage">Usage</TabsTrigger>
          <TabsTrigger value="history" data-testid="tab-history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="plans" className="mt-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {(Object.entries(PLAN_CONFIGS) as [PlanType, typeof PLAN_CONFIGS[PlanType]][]).map(([key, plan]) => {
              const Icon = PLAN_ICONS[key] || Zap;
              const isCurrent = currentPlan === key;
              const isUpgrade = getPlanRank(key) > getPlanRank(currentPlan as PlanType);

              return (
                <Card
                  key={key}
                  className={`relative card-lift ${PLAN_COLORS[key]} ${isCurrent ? "ring-2 ring-primary" : ""} ${key === "pro" ? "shadow-lg border-primary/60 bg-gradient-to-b from-primary/[0.07] to-transparent" : ""}`}
                  data-testid={`card-plan-${key}`}
                >
                  {key === "pro" && (
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                      <Badge className="bg-gradient-to-r from-primary to-fuchsia-500 text-primary-foreground border-0 shadow-md">Most Popular</Badge>
                    </div>
                  )}
                  <CardHeader className="pb-3">
                    <div className="flex items-center gap-2">
                      <Icon className="h-5 w-5 text-primary" />
                      <CardTitle className="text-lg font-display">{plan.name}</CardTitle>
                    </div>
                    <div className="mt-2">
                      {plan.price === 0 ? (
                        <span className="text-3xl font-display font-semibold">Free</span>
                      ) : (
                        <div className="flex items-baseline gap-1">
                          <span className="text-3xl font-display font-semibold tabular-nums">&#8377;{plan.price}</span>
                          <span className="text-sm text-muted-foreground">/month</span>
                        </div>
                      )}
                      <div className="mt-2 flex items-center gap-1.5 text-sm">
                        <Coins className="h-3.5 w-3.5 text-primary" />
                        <span className="font-medium tabular-nums">{plan.credits} credits</span>
                        <span className="text-xs text-muted-foreground">
                          {plan.price > 0
                            ? `\u00b7 \u20b9${(plan.price / plan.credits).toFixed(0)}/credit`
                            : "every month"}
                        </span>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="pb-3">
                    <ul className="space-y-2">
                      {plan.features.map((feature, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm">
                          <Check className="h-4 w-4 text-green-500 shrink-0 mt-0.5" />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                  <CardFooter>
                    {isCurrent ? (
                      <Button variant="outline" className="w-full" disabled data-testid={`button-plan-${key}-current`}>
                        Current Plan
                      </Button>
                    ) : isUpgrade ? (
                      <Button 
                        className="w-full" 
                        onClick={() => upgradeMutation.mutate(key)}
                        disabled={upgradeMutation.isPending}
                        data-testid={`button-plan-${key}-upgrade`}
                      >
                        {upgradeMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        ) : (
                          <ArrowRight className="h-4 w-4 mr-2" />
                        )}
                        Upgrade
                      </Button>
                    ) : (
                      <Button variant="outline" className="w-full" disabled data-testid={`button-plan-${key}-lower`}>
                        Downgrade N/A
                      </Button>
                    )}
                  </CardFooter>
                </Card>
              );
            })}
          </div>
        </TabsContent>

        <TabsContent value="usage" className="mt-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card data-testid="card-messages-usage">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <BarChart3 className="h-5 w-5" />
                  Credits Used
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-center pt-2 pb-4">
                  <p className="text-4xl font-bold">{fmtCredits(creditsUsed)}</p>
                  <p className="text-muted-foreground">of {creditsTotal} credits this cycle</p>
                  <Progress value={usagePercent} className="h-3 mt-4" />
                  <p className="text-xs text-muted-foreground mt-2">
                    {fmtCredits(creditsLeft)} remaining
                  </p>
                </div>
                {breakdown.length > 0 && (
                  <div className="space-y-2 border-t border-border pt-3">
                    {breakdown.map((b) => {
                      const meta = TXN_META[b.type] || { label: b.type, icon: Coins };
                      const Icon = meta.icon;
                      return (
                        <div key={b.type} className="flex items-center justify-between text-sm" data-testid={`breakdown-${b.type}`}>
                          <span className="flex items-center gap-2 text-muted-foreground">
                            <Icon className="h-3.5 w-3.5" />
                            {meta.label}
                            <span className="text-xs opacity-70">&times;{b.count}</span>
                          </span>
                          <span className="font-medium">{fmtCredits(b.credits)} cr</span>
                        </div>
                      );
                    })}
                  </div>
                )}
                {pricing && (
                  <p className="text-[11px] text-muted-foreground mt-3 leading-relaxed">
                    AI work is billed by effort: {fmtCredits(pricing.aiMin)}&ndash;{fmtCredits(pricing.aiMax)} credits per message.
                    Deployments cost {fmtCredits(pricing.deployment)} credit each.
                  </p>
                )}
              </CardContent>
            </Card>
            <Card data-testid="card-projects-usage">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Rocket className="h-5 w-5" />
                  Projects
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-center py-4">
                  <p className="text-4xl font-bold">{billing?.usage?.projectCount || 0}</p>
                  <p className="text-muted-foreground">
                    of {billing?.usage?.maxProjects === -1 ? "unlimited" : billing?.usage?.maxProjects || 2} projects
                  </p>
                  {billing?.usage?.maxProjects !== -1 && (
                    <Progress 
                      value={Math.round(((billing?.usage?.projectCount || 0) / (billing?.usage?.maxProjects || 2)) * 100)} 
                      className="h-3 mt-4" 
                    />
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="mt-4" data-testid="card-plan-features">
            <CardHeader>
              <CardTitle className="text-lg">Plan Features</CardTitle>
              <CardDescription>What's included in your {PLAN_CONFIGS[currentPlan as PlanType]?.name} plan</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {compareFeatures(currentPlan as PlanType).map((f, i) => (
                  <div key={i} className={`flex items-center gap-2 text-sm ${f.included ? "" : "text-muted-foreground"}`}>
                    {f.included ? (
                      <Check className="h-4 w-4 text-green-500 shrink-0" />
                    ) : (
                      <X className="h-4 w-4 text-red-400 shrink-0" />
                    )}
                    <span>{f.label}</span>
                  </div>
                ))}
              </div>
              {currentPlan === "free" && (
                <Button className="mt-4" onClick={() => setActiveTab("plans")} data-testid="button-view-plans">
                  View upgrade options
                </Button>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="history" className="mt-6 space-y-4">
          <Card data-testid="card-credit-activity">
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Coins className="h-5 w-5" />
                Credit Activity
              </CardTitle>
              <CardDescription>Recent charges and top-ups</CardDescription>
            </CardHeader>
            <CardContent>
              {transactions.length === 0 ? (
                <div className="text-center py-6 text-muted-foreground">
                  <Coins className="h-10 w-10 mx-auto mb-3 opacity-50" />
                  <p className="text-sm">No credit activity yet</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {transactions.map((txn) => {
                    const meta = TXN_META[txn.type] || { label: txn.type, icon: Coins };
                    const Icon = meta.icon;
                    const isSpend = txn.credits < 0;
                    return (
                      <div
                        key={txn.id}
                        className="flex items-center justify-between gap-3 py-2 border-b border-border/50 last:border-0"
                        data-testid={`txn-${txn.id}`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{meta.label}</p>
                            <p className="text-xs text-muted-foreground">
                              {new Date(txn.createdAt).toLocaleString()}
                            </p>
                          </div>
                        </div>
                        <span className={`text-sm font-semibold shrink-0 ${isSpend ? "text-foreground" : "text-green-500"}`}>
                          {isSpend ? "" : "+"}{fmtCredits(txn.credits)} cr
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <Card data-testid="card-payment-history">
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <CreditCard className="h-5 w-5" />
                Payment History
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(!billing?.payments || billing.payments.length === 0) ? (
                <div className="text-center py-8 text-muted-foreground">
                  <CreditCard className="h-10 w-10 mx-auto mb-3 opacity-50" />
                  <p>No payment history yet</p>
                  <p className="text-sm mt-1">Payments will appear here after you upgrade</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {billing.payments.map((payment: any) => (
                    <div
                      key={payment.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-lg bg-muted/30 border border-border"
                      data-testid={`payment-${payment.id}`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-sm truncate">
                          {PLAN_CONFIGS[payment.plan as PlanType]?.name || payment.plan} Plan
                        </p>
                        <p className="text-xs text-muted-foreground truncate">
                          {new Date(payment.createdAt).toLocaleDateString()} &middot; {payment.cashfreeOrderId}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-medium">&#8377;{payment.amount}</p>
                        <Badge 
                          variant={payment.status === "paid" ? "default" : payment.status === "pending" ? "secondary" : "destructive"}
                          className="text-xs"
                        >
                          {payment.status}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function getPlanRank(plan: PlanType): number {
  const ranks: Record<string, number> = { free: 0, starter: 1, pro: 2, business: 3 };
  return ranks[plan] ?? 0;
}

function compareFeatures(plan: PlanType) {
  const allFeatures = [
    { label: "Pay-per-work AI credits", plans: ["free", "starter", "pro", "business"] },
    { label: "AI code generation", plans: ["free", "starter", "pro", "business"] },
    { label: "Basic frameworks (React, Node.js)", plans: ["free", "starter", "pro", "business"] },
    { label: "All frameworks & templates", plans: ["starter", "pro", "business"] },
    { label: "Integration boilerplates", plans: ["starter", "pro", "business"] },
    { label: "Code analysis tools", plans: ["starter", "pro", "business"] },
    { label: "Vision & image analysis", plans: ["pro", "business"] },
    { label: "Extended thinking mode", plans: ["pro", "business"] },
    { label: "Priority support", plans: ["pro", "business"] },
    { label: "API access", plans: ["business"] },
    { label: "Dedicated support", plans: ["business"] },
  ];
  return allFeatures.map(f => ({ label: f.label, included: f.plans.includes(plan) }));
}
