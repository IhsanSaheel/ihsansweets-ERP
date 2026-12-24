-- SaaS foundation for Etihad Traders.
-- Staged on the development branch only. Existing Ihsan organisation and records are preserved.

create table if not exists public.etihad_platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.etihad_subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text not null default '',
  billing_interval text not null default 'monthly'
    check (billing_interval in ('monthly','yearly','lifetime')),
  price numeric(12,2) not null default 0 check (price >= 0),
  currency text not null default 'PKR',
  trial_days integer not null default 0 check (trial_days >= 0),
  max_users integer,
  max_branches integer,
  is_public boolean not null default false,
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.etihad_registration_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_name text not null check (length(btrim(business_name)) between 2 and 160),
  contact_email text not null,
  contact_name text not null check (length(btrim(contact_name)) between 2 and 120),
  contact_phone text,
  status text not null default 'pending'
    check (status in ('pending','approved','rejected')),
  admin_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  organization_id uuid references public.etihad_organizations(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id)
);

create table if not exists public.etihad_subscriptions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null unique references public.etihad_organizations(id) on delete cascade,
  plan_id uuid not null references public.etihad_subscription_plans(id),
  status text not null default 'active'
    check (status in ('trialing','active','past_due','expired','cancelled')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  billing_interval text not null default 'monthly'
    check (billing_interval in ('monthly','yearly','lifetime')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists etihad_registration_requests_status_created_idx
  on public.etihad_registration_requests(status, created_at desc);
create index if not exists etihad_subscriptions_status_ends_idx
  on public.etihad_subscriptions(status, ends_at);

alter table public.etihad_platform_admins enable row level security;
alter table public.etihad_subscription_plans enable row level security;
alter table public.etihad_registration_requests enable row level security;
alter table public.etihad_subscriptions enable row level security;

drop policy if exists "Platform admins can read their own admin status" on public.etihad_platform_admins;
create policy "Platform admins can read their own admin status"
  on public.etihad_platform_admins for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Anyone can read public active plans" on public.etihad_subscription_plans;
create policy "Anyone can read public active plans"
  on public.etihad_subscription_plans for select to anon, authenticated
  using (is_public = true and is_active = true);

drop policy if exists "Platform admins can manage plans" on public.etihad_subscription_plans;
create policy "Platform admins can manage plans"
  on public.etihad_subscription_plans for all to authenticated
  using (exists (select 1 from public.etihad_platform_admins a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.etihad_platform_admins a where a.user_id = (select auth.uid())));

drop policy if exists "Users can read their own registration request" on public.etihad_registration_requests;
create policy "Users can read their own registration request"
  on public.etihad_registration_requests for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Platform admins can review registration requests" on public.etihad_registration_requests;
create policy "Platform admins can review registration requests"
  on public.etihad_registration_requests for all to authenticated
  using (exists (select 1 from public.etihad_platform_admins a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.etihad_platform_admins a where a.user_id = (select auth.uid())));

drop policy if exists "Platform admins can manage subscriptions" on public.etihad_subscriptions;
create policy "Platform admins can manage subscriptions"
  on public.etihad_subscriptions for all to authenticated
  using (exists (select 1 from public.etihad_platform_admins a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.etihad_platform_admins a where a.user_id = (select auth.uid())));

-- Public starter plan gives newly approved businesses a 14-day trial.
insert into public.etihad_subscription_plans
  (code, name, description, billing_interval, price, currency, trial_days, is_public, is_active)
values
  ('starter-trial', 'Starter Trial', '14-day trial for newly approved businesses.', 'monthly', 0, 'PKR', 14, true, true)
on conflict (code) do nothing;

-- Private grandfathered plan keeps the original Ihsan workspace active.
insert into public.etihad_subscription_plans
  (code, name, description, billing_interval, price, currency, trial_days, is_public, is_active)
values
  ('ihsan-legacy', 'Existing Ihsan Business',
   'Grandfathered subscription for the original Ihsan Sweets & Supplies workspace.',
   'lifetime', 0, 'PKR', 0, false, true)
on conflict (code) do nothing;

insert into public.etihad_subscriptions (org_id, plan_id, status, billing_interval, ends_at)
select o.id, p.id, 'active', 'lifetime', null
from public.etihad_organizations o
cross join public.etihad_subscription_plans p
where o.id = 'd343ea3c-6c19-48f8-bf06-d47f883debcb'
  and p.code = 'ihsan-legacy'
on conflict (org_id) do nothing;

create or replace function public.etihad_is_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.etihad_memberships m
    join public.etihad_subscriptions s on s.org_id = m.org_id
    where m.org_id = p_org_id
      and m.user_id = (select auth.uid())
      and m.active = true
      and s.status in ('trialing','active')
      and (s.ends_at is null or s.ends_at > now())
  );
$$;
revoke all on function public.etihad_is_member(uuid) from public;
grant execute on function public.etihad_is_member(uuid) to authenticated;

create or replace function public.etihad_is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.etihad_platform_admins a
    where a.user_id = (select auth.uid())
  );
$$;
revoke all on function public.etihad_is_platform_admin() from public;
grant execute on function public.etihad_is_platform_admin() to authenticated;

create or replace function public.etihad_submit_registration(
  p_business_name text,
  p_contact_name text,
  p_contact_phone text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_email_confirmed_at timestamptz;
  v_request_id uuid;
begin
  if v_user_id is null then raise exception 'Login required'; end if;
  if length(btrim(coalesce(p_business_name,''))) not between 2 and 160 then
    raise exception 'Enter a valid business name';
  end if;
  if length(btrim(coalesce(p_contact_name,''))) not between 2 and 120 then
    raise exception 'Enter a valid contact name';
  end if;

  select lower(u.email), u.email_confirmed_at
    into v_email, v_email_confirmed_at
  from auth.users u where u.id = v_user_id;

  if v_email is null or v_email_confirmed_at is null then
    raise exception 'Please verify your email address before submitting a business registration';
  end if;

  if exists (
    select 1 from public.etihad_memberships m
    where m.user_id = v_user_id and m.active = true
  ) then
    raise exception 'This account already belongs to an active business';
  end if;

  insert into public.etihad_registration_requests
    (user_id, business_name, contact_email, contact_name, contact_phone)
  values
    (v_user_id, btrim(p_business_name), v_email, btrim(p_contact_name), nullif(btrim(p_contact_phone),''))
  on conflict (user_id) do update
    set business_name = excluded.business_name,
        contact_email = excluded.contact_email,
        contact_name = excluded.contact_name,
        contact_phone = excluded.contact_phone,
        status = 'pending', admin_note = null, reviewed_by = null, reviewed_at = null,
        organization_id = null, updated_at = now()
  returning id into v_request_id;

  return v_request_id;
end;
$$;
revoke all on function public.etihad_submit_registration(text,text,text) from public;
grant execute on function public.etihad_submit_registration(text,text,text) to authenticated;

create or replace function public.etihad_review_registration(
  p_request_id uuid,
  p_decision text,
  p_plan_id uuid default null,
  p_trial_days integer default 0,
  p_admin_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.etihad_registration_requests%rowtype;
  v_org_id uuid;
  v_plan public.etihad_subscription_plans%rowtype;
  v_end timestamptz;
  v_effective_trial_days integer;
begin
  if not public.etihad_is_platform_admin() then
    raise exception 'Platform administrator access required';
  end if;
  if p_decision not in ('approve','reject') then raise exception 'Invalid review decision'; end if;

  select * into v_request
  from public.etihad_registration_requests
  where id = p_request_id
  for update;
  if not found then raise exception 'Registration request not found'; end if;
  if v_request.status <> 'pending' then raise exception 'This request has already been reviewed'; end if;

  if p_decision = 'reject' then
    update public.etihad_registration_requests
      set status = 'rejected', admin_note = p_admin_note, reviewed_by = auth.uid(),
          reviewed_at = now(), updated_at = now()
      where id = p_request_id;
    return null;
  end if;

  if p_plan_id is null then raise exception 'Select a subscription plan'; end if;
  select * into v_plan
  from public.etihad_subscription_plans
  where id = p_plan_id and is_active = true
  for share;
  if not found then raise exception 'Selected subscription plan is unavailable'; end if;

  v_effective_trial_days := greatest(0, least(
    case when coalesce(p_trial_days, 0) > 0 then p_trial_days else v_plan.trial_days end,
    365
  ));

  insert into public.etihad_organizations(name, owner_user_id)
    values (v_request.business_name, v_request.user_id)
    returning id into v_org_id;

  insert into public.etihad_memberships(org_id, user_id, role, active)
    values (v_org_id, v_request.user_id, 'owner', true);

  if v_effective_trial_days > 0 then
    v_end := now() + make_interval(days => v_effective_trial_days);
  elsif v_plan.billing_interval = 'monthly' then
    v_end := now() + interval '1 month';
  elsif v_plan.billing_interval = 'yearly' then
    v_end := now() + interval '1 year';
  else
    v_end := null;
  end if;

  insert into public.etihad_subscriptions
    (org_id, plan_id, status, starts_at, ends_at, billing_interval, created_by)
  values
    (v_org_id, v_plan.id,
     case when v_effective_trial_days > 0 then 'trialing' else 'active' end,
     now(), v_end, v_plan.billing_interval, auth.uid());

  update public.etihad_registration_requests
    set status = 'approved', organization_id = v_org_id, admin_note = p_admin_note,
        reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now()
    where id = p_request_id;

  return v_org_id;
end;
$$;
revoke all on function public.etihad_review_registration(uuid,text,uuid,integer,text) from public;
grant execute on function public.etihad_review_registration(uuid,text,uuid,integer,text) to authenticated;

-- New tenants must be provisioned only through the reviewed registration workflow.
create or replace function public.etihad_create_organization(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'New business registration requires platform approval. Submit a registration request instead.';
end;
$$;
revoke all on function public.etihad_create_organization(text) from public;
grant execute on function public.etihad_create_organization(text) to authenticated;

comment on table public.etihad_registration_requests is
  'Self-service business applications awaiting platform administrator review.';
comment on table public.etihad_subscriptions is
  'Per-organisation subscription and access lifecycle.';
