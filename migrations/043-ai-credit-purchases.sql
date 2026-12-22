-- 043: Bought AI credit packs
--
-- Credit packs used to be added to subscriptions.max_ai_credits_per_month, which every plan
-- update from Stripe resets to the plan's allowance, so bought credits could disappear. Spending
-- already uses user_profiles.ai_credits_purchased (never expires, spent first), so packs now go there.
--
-- ai_credit_purchases records each Stripe checkout once, so a webhook Stripe re-sends can't add
-- the same pack twice, and gives support a list of what each user bought.
--
-- Run by hand in the Supabase SQL editor. Safe to run more than once.
-- Until it is run, the app still adds packs to ai_credits_purchased, without the re-send protection.

alter table user_profiles add column if not exists ai_credits_purchased integer not null default 0;

create table if not exists ai_credit_purchases (
  stripe_checkout_session_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  credits integer not null check (credits > 0),
  amount_total integer,           -- in the currency's smallest unit (cents)
  currency text,
  created_at timestamptz not null default now()
);

create index if not exists ai_credit_purchases_user_id_idx on ai_credit_purchases (user_id);

alter table ai_credit_purchases enable row level security;
drop policy if exists "Users read their own credit purchases" on ai_credit_purchases;
create policy "Users read their own credit purchases" on ai_credit_purchases
  for select using (auth.uid() = user_id);

-- Records the checkout and adds its credits in one transaction. Returns false (and changes
-- nothing) when this checkout was already applied.
create or replace function apply_ai_credit_purchase(
  p_session_id text,
  p_user_id uuid,
  p_credits integer,
  p_amount_total integer default null,
  p_currency text default null
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into ai_credit_purchases (stripe_checkout_session_id, user_id, credits, amount_total, currency)
  values (p_session_id, p_user_id, p_credits, p_amount_total, p_currency)
  on conflict (stripe_checkout_session_id) do nothing;

  if not found then
    return false;
  end if;

  insert into user_profiles (id, ai_credits_purchased)
  values (p_user_id, p_credits)
  on conflict (id) do update
    set ai_credits_purchased = coalesce(user_profiles.ai_credits_purchased, 0) + excluded.ai_credits_purchased;

  return true;
end;
$$;

-- Only the server (service role) may call it
revoke all on function apply_ai_credit_purchase(text, uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function apply_ai_credit_purchase(text, uuid, integer, integer, text) to service_role;
