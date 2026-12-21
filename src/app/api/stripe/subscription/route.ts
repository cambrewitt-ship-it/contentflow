import { NextRequest, NextResponse } from 'next/server';
import { getUserSubscription, getBillingHistory, upsertSubscription } from '@/lib/subscriptionHelpers';
import { stripe, getTierByPriceId } from '@/lib/stripe';
import logger from '@/lib/logger';
import { requireAuth } from '@/lib/authHelpers';

// Force dynamic rendering - prevents static generation at build time
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (auth.error) return auth.error;
    const { user, supabase } = auth;

    // Get user's subscription and billing history
    let subscription = await getUserSubscription(user.id);
    
    // Auto-fix: If subscription exists but is missing critical fields, fix it
    if (subscription && subscription.stripe_subscription_id && !subscription.stripe_price_id) {
      try {
        logger.info(`Auto-fixing subscription for user ${user.id} - missing stripe_price_id`);
        
        // Retrieve subscription from Stripe
        const stripeSubscription = await stripe.subscriptions.retrieve(
          subscription.stripe_subscription_id
        );

        const priceId = stripeSubscription.items.data[0]?.price.id;
        // As of the 2025-09-30 API version, period dates live on the
        // subscription item, not the subscription itself.
        const periodStart = stripeSubscription.items.data[0]?.current_period_start;
        const periodEnd = stripeSubscription.items.data[0]?.current_period_end;

        if (priceId) {
          const tier = getTierByPriceId(priceId);
          
          // Update the subscription with missing data
          subscription = await upsertSubscription({
            user_id: user.id,
            stripe_customer_id: subscription.stripe_customer_id,
            stripe_subscription_id: subscription.stripe_subscription_id,
            stripe_price_id: priceId,
            subscription_tier: tier || subscription.subscription_tier,
            subscription_status: stripeSubscription.status,
            current_period_start: periodStart ? new Date(periodStart * 1000).toISOString() : undefined,
            current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : undefined,
            cancel_at_period_end: stripeSubscription.cancel_at_period_end,
          });
          
          logger.info(`✅ Auto-fixed subscription for user ${user.id}`);
        }
      } catch (fixError) {
        logger.error('Error auto-fixing subscription:', fixError);
        // Continue with original subscription even if fix fails
      }
    }
    
    const billingHistory = subscription
      ? await getBillingHistory(user.id)
      : [];

    // Bought credit packs (never expire, spent before the monthly allowance)
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('ai_credits_purchased')
      .eq('id', user.id)
      .maybeSingle();

    return NextResponse.json({
      subscription,
      billingHistory,
      purchasedCredits: profile?.ai_credits_purchased ?? 0,
    });
  } catch (error) {
    logger.error('Get subscription error:', error);
    return NextResponse.json(
      { error: 'Failed to get subscription' },
      { status: 500 }
    );
  }
}
