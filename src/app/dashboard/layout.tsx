"use client";
import { useState, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Clock, ArrowRight, AlertCircle, CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import Sidebar from "@/components/Sidebar";
import TopBar from "@/components/TopBar";
import MobileBottomNav from "@/components/MobileBottomNav";
import { useAuth } from "@/contexts/AuthContext";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import { loginUrlForCurrentPage } from "@/lib/returnPath";
import { BackgroundSendsBanner } from "@/components/BackgroundSendsBanner";

// Module-level cache: set to true once we confirm the user has ≥1 client.
// Resets on hard page refresh (by design — keeps the gate accurate).
let profileCheckCache: boolean | null = null;

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Expanded by default everywhere; the calendar's Board view asks for it collapsed (see below)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, getAccessToken } = useAuth();
  type GateState = 'ok' | 'no-subscription' | 'trial-expired' | 'payment-issue' | 'canceled';
  const [gateState, setGateState] = useState<GateState>('ok');
  const [trialCheckDone, setTrialCheckDone] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);

  const isOnNewClientPage = pathname === '/dashboard/clients/new';
  const clientIdForNav = pathname?.match(/^\/dashboard\/client\/([^/]+)/)?.[1] ?? null;

  // Sidebar is a collapsible column on desktop and an always-expanded drawer on mobile
  const [isDesktop, setIsDesktop] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // The calendar's Board view is wide, so the sidebar starts collapsed there and
  // expands again when the user switches view or leaves the calendar.
  useEffect(() => {
    const onBoardView = (e: Event) => {
      const active = (e as CustomEvent<{ active: boolean }>).detail?.active;
      setSidebarCollapsed(!!active);
    };
    window.addEventListener('calendar-board-view', onBoardView);
    return () => window.removeEventListener('calendar-board-view', onBoardView);
  }, []);

  // Close the mobile drawer whenever the route changes
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  // While checking the business-profile gate we show a loading state
  const [profileGateLoading, setProfileGateLoading] = useState(
    !isOnNewClientPage && profileCheckCache !== true
  );

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!loading && !user && pathname?.startsWith('/dashboard')) {
      console.log('🔒 Not authenticated, redirecting to login...');
      router.push(loginUrlForCurrentPage());
    }
  }, [user, loading, router, pathname]);

  // Trial expiry gate: if the trial has ended, block all dashboard access
  useEffect(() => {
    if (loading || !user) return;

    async function checkTrialExpiry() {
      try {
        const { data, error } = await supabase
          .from('subscriptions')
          .select('subscription_tier, subscription_status, current_period_end')
          .eq('user_id', user!.id)
          .maybeSingle();

        if (error) {
          // Genuine query/network error — don't block the user
          return;
        }

        if (!data) {
          // No subscription row at all — signup never completed Checkout
          setGateState('no-subscription');
        } else if (data.subscription_tier === 'trial') {
          // Legacy no-CC trial row — unchanged logic
          const statusExpired = data.subscription_status === 'expired';
          const dateExpired = !!data.current_period_end && new Date(data.current_period_end) < new Date();
          setGateState(statusExpired || dateExpired ? 'trial-expired' : 'ok');
        } else if (data.subscription_status === 'active' || data.subscription_status === 'trialing') {
          setGateState('ok');
        } else if (data.subscription_status === 'past_due' || data.subscription_status === 'unpaid') {
          setGateState('payment-issue');
        } else if (data.subscription_status === 'canceled' || data.subscription_status === 'incomplete_expired') {
          setGateState('canceled');
        } else {
          // Unrecognized status — don't block defensively
          setGateState('ok');
        }
      } catch {
        // On unexpected error, don't block the user
      } finally {
        setTrialCheckDone(true);
      }
    }

    checkTrialExpiry();
  }, [user?.id, loading]);

  // Business-profile gate: block access to dashboard routes until the user
  // has created at least one client (business profile).
  useEffect(() => {
    if (loading || !user) return;

    // The creation page itself is always accessible — no gate needed
    if (isOnNewClientPage) {
      setProfileGateLoading(false);
      return;
    }

    // Already confirmed in this session
    if (profileCheckCache === true) {
      setProfileGateLoading(false);
      return;
    }

    const token = getAccessToken();
    if (!token) {
      setProfileGateLoading(false);
      return;
    }

    setProfileGateLoading(true);

    fetch('/api/clients', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((data) => {
        const hasClients = (data.clients?.length ?? 0) > 0;
        if (hasClients) {
          profileCheckCache = true;
          setProfileGateLoading(false);
        } else {
          // No business profile yet — redirect to creation page
          router.replace('/dashboard/clients/new');
        }
      })
      .catch(() => {
        // On network error don't block the user indefinitely
        setProfileGateLoading(false);
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, isOnNewClientPage, loading]);

  // Show loading while authenticating or running the profile gate check
  if (loading || !user || profileGateLoading || !trialCheckDone) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-4"></div>
          <p>
            {loading
              ? 'Loading...'
              : profileGateLoading
              ? 'Setting up your workspace...'
              : 'Redirecting to login...'}
          </p>
        </div>
      </div>
    );
  }

  // Trial expired (legacy no-CC trial) — lock out the entire dashboard
  if (gateState === 'trial-expired') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full text-center">
          <div className="w-20 h-20 bg-orange-100 rounded-full flex items-center justify-center mx-auto mb-6">
            <Clock className="h-10 w-10 text-orange-500" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-3">Your Trial Has Ended</h1>
          <p className="text-muted-foreground mb-8">
            Your free trial has expired. Choose a plan to continue using Content Manager and keep your business profiles, content, and calendar.
          </p>
          <Link href="/pricing">
            <Button size="lg" className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white">
              View Pricing Plans
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <p className="text-xs text-muted-foreground mt-4">
            Need help?{' '}
            <Link href="/contact" className="text-blue-600 hover:underline">Contact us</Link>
          </p>
        </div>
      </div>
    );
  }

  // No subscription row at all — signup never completed Checkout
  if (gateState === 'no-subscription') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full text-center">
          <div className="w-20 h-20 bg-yellow-100 rounded-full flex items-center justify-center mx-auto mb-6">
            <AlertCircle className="h-10 w-10 text-yellow-500" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-3">No Active Subscription</h1>
          <p className="text-muted-foreground mb-8">
            You don&apos;t have an active subscription yet. Choose a plan to get started with your 7-day free trial.
          </p>
          <Link href="/pricing">
            <Button size="lg" className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white">
              View Pricing Plans
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <p className="text-xs text-muted-foreground mt-4">
            Need help?{' '}
            <Link href="/contact" className="text-blue-600 hover:underline">Contact us</Link>
          </p>
        </div>
      </div>
    );
  }

  // Payment failed (e.g. the card declined when the trial converted) —
  // send them to the billing portal to fix their payment method
  if (gateState === 'payment-issue') {
    const handleManageBilling = async () => {
      try {
        setPortalLoading(true);
        const accessToken = getAccessToken();
        if (!accessToken) return;

        const response = await fetch('/api/stripe/portal', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        });
        const data = await response.json();
        if (response.ok && data.url) {
          window.location.href = data.url;
        } else {
          setPortalLoading(false);
        }
      } catch {
        setPortalLoading(false);
      }
    };

    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full text-center">
          <div className="w-20 h-20 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-6">
            <CreditCard className="h-10 w-10 text-red-500" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-3">There&apos;s a Problem With Your Payment</h1>
          <p className="text-muted-foreground mb-8">
            We couldn&apos;t process your last payment. Update your payment method to keep using Content Manager.
          </p>
          <Button
            size="lg"
            onClick={handleManageBilling}
            disabled={portalLoading}
            className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white"
          >
            {portalLoading ? 'Loading...' : 'Update Payment Method'}
            {!portalLoading && <ArrowRight className="h-4 w-4" />}
          </Button>
          <p className="text-xs text-muted-foreground mt-4">
            Need help?{' '}
            <Link href="/contact" className="text-blue-600 hover:underline">Contact us</Link>
          </p>
        </div>
      </div>
    );
  }

  // Subscription canceled — send back to pricing to resubscribe
  if (gateState === 'canceled') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full text-center">
          <div className="w-20 h-20 bg-orange-100 rounded-full flex items-center justify-center mx-auto mb-6">
            <Clock className="h-10 w-10 text-orange-500" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-3">Your Subscription Has Ended</h1>
          <p className="text-muted-foreground mb-8">
            Choose a plan to continue using Content Manager and keep your business profiles, content, and calendar.
          </p>
          <Link href="/pricing">
            <Button size="lg" className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white">
              View Pricing Plans
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <p className="text-xs text-muted-foreground mt-4">
            Need help?{' '}
            <Link href="/contact" className="text-blue-600 hover:underline">Contact us</Link>
          </p>
        </div>
      </div>
    );
  }
  
  return (
    <div className="h-dvh bg-background overflow-hidden flex">
      {/* Sidebar: static column on desktop, slide-in drawer on mobile */}
      <div
        className={`
          fixed inset-y-0 left-0 z-50 shadow-xl md:shadow-none
          md:static md:z-auto md:flex-shrink-0 md:h-full
          transform transition-transform duration-300 ease-in-out md:transform-none
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
        `}
      >
        <Sidebar
          collapsed={isDesktop ? sidebarCollapsed : false}
          onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        />
      </div>

      {/* Mobile drawer backdrop */}
      {sidebarOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/50 z-40"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <div className="flex-shrink-0">
          <TopBar onMenuClick={() => setSidebarOpen(true)} />
        </div>

        {/* Page Content - leaves room for the mobile bottom nav */}
        <div className={`flex-1 overflow-y-auto overflow-x-hidden ${clientIdForNav ? 'pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0' : ''}`}>
          {children}
        </div>

        {clientIdForNav && (
          <MobileBottomNav clientId={clientIdForNav} onMenuClick={() => setSidebarOpen(true)} />
        )}
      </div>

      {/* A post still being sent (Instagram video compressing): stays up on every page */}
      <BackgroundSendsBanner />
    </div>
  );
} 