-- Тарифні плани, підписки на 30 днів та кредити на платні AI-моделі.
--
-- Кредити ведуться як журнал операцій (credit_ledger), у який можна тільки додавати рядки.
-- Поточний залишок простору лежить у credit_balances і змінюється лише тригером журналу,
-- тому залишок завжди дорівнює сумі операцій і не може стати від'ємним.

-- Доступ до даних простору: учасник простору або адміністратор застосунку.
create or replace function public.can_access_workspace(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_user_is_admin() or public.is_workspace_member(p_workspace_id)
$$;

revoke execute on function public.can_access_workspace(uuid) from public, anon;
grant execute on function public.can_access_workspace(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Довідники: тарифні плани та пакети кредитів
-- ---------------------------------------------------------------------------

create table if not exists public.plans (
  code text primary key,
  name text not null,
  workspace_type text not null,
  price_minor integer not null,
  currency text not null default 'UAH',
  period_days integer not null default 30,
  included_credits integer not null default 0,
  seat_limit integer,
  brand_limit integer,
  is_active boolean not null default true,
  sort_order smallint not null default 0,
  created_at timestamptz not null default now(),
  constraint plans_code_format check (code ~ '^[a-z][a-z0-9_]{2,40}$'),
  constraint plans_workspace_type_check check (workspace_type in ('personal', 'team')),
  constraint plans_price_minor_check check (price_minor >= 0),
  constraint plans_period_days_check check (period_days > 0),
  constraint plans_included_credits_check check (included_credits >= 0),
  constraint plans_seat_limit_check check (seat_limit is null or seat_limit > 0),
  constraint plans_brand_limit_check check (brand_limit is null or brand_limit > 0),
  -- особистий простір завжди на одного користувача
  constraint plans_personal_single_seat check (workspace_type <> 'personal' or seat_limit = 1)
);

comment on table public.plans is 'Тарифні плани: тип простору, ціна за період, кредити в комплекті, обмеження.';
comment on column public.plans.price_minor is 'Ціна за період у мінімальних одиницях валюти (копійках).';
comment on column public.plans.included_credits is 'Скільки кредитів нараховується на початку кожного оплаченого періоду.';

create table if not exists public.credit_packs (
  code text primary key,
  name text not null,
  credits integer not null,
  price_minor integer not null,
  currency text not null default 'UAH',
  is_active boolean not null default true,
  sort_order smallint not null default 0,
  created_at timestamptz not null default now(),
  constraint credit_packs_code_format check (code ~ '^[a-z][a-z0-9_]{2,40}$'),
  constraint credit_packs_credits_check check (credits > 0),
  constraint credit_packs_price_minor_check check (price_minor > 0)
);

comment on table public.credit_packs is 'Пакети кредитів, які докуповуються окремо від підписки.';

-- ---------------------------------------------------------------------------
-- Платежі: за що саме заплатили
-- ---------------------------------------------------------------------------

alter table public.workspace_payments
  add column if not exists purpose text not null default 'workspace_activation',
  add column if not exists plan_code text references public.plans(code) on delete restrict,
  add column if not exists credit_pack_code text references public.credit_packs(code) on delete restrict;

alter table public.workspace_payments
  drop constraint if exists workspace_payments_purpose_check;

alter table public.workspace_payments
  add constraint workspace_payments_purpose_check check (
    (purpose = 'workspace_activation' and credit_pack_code is null)
    or (purpose = 'subscription' and plan_code is not null and credit_pack_code is null)
    or (purpose = 'credit_topup' and credit_pack_code is not null and plan_code is null)
  );

comment on column public.workspace_payments.purpose is
  'workspace_activation — разова активація простору (стара модель), subscription — оплата періоду плану, credit_topup — докупівля кредитів.';

-- ---------------------------------------------------------------------------
-- Підписки
-- ---------------------------------------------------------------------------

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  plan_code text not null references public.plans(code) on delete restrict,
  status text not null default 'active',
  period_start timestamptz not null default now(),
  period_end timestamptz not null,
  payment_id uuid references public.workspace_payments(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscriptions_status_check check (status in ('active', 'expired', 'cancelled')),
  constraint subscriptions_period_check check (period_end > period_start)
);

comment on table public.subscriptions is 'Оплачені періоди плану для простору. Період передплачений, автопродовження немає.';

-- у простору може бути лише одна чинна підписка
create unique index if not exists subscriptions_one_active_per_workspace
  on public.subscriptions (workspace_id)
  where status = 'active';

create index if not exists subscriptions_workspace_period_idx
  on public.subscriptions (workspace_id, period_end desc);

-- один платіж оплачує не більше однієї підписки
create unique index if not exists subscriptions_payment_id_key
  on public.subscriptions (payment_id)
  where payment_id is not null;

drop trigger if exists set_subscriptions_updated_at on public.subscriptions;
create trigger set_subscriptions_updated_at
before update on public.subscriptions
for each row
execute function public.set_row_updated_at();

-- ---------------------------------------------------------------------------
-- Кредити
-- ---------------------------------------------------------------------------

create table if not exists public.credit_balances (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  balance integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint credit_balances_non_negative check (balance >= 0)
);

comment on table public.credit_balances is 'Поточний залишок кредитів простору. Змінюється лише тригером credit_ledger.';

create table if not exists public.credit_ledger (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  delta integer not null,
  reason text not null,
  balance_after integer not null,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  payment_id uuid references public.workspace_payments(id) on delete set null,
  note text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint credit_ledger_delta_check check (delta <> 0),
  constraint credit_ledger_reason_check check (
    reason in ('subscription_grant', 'topup', 'generation_charge', 'refund', 'expiry', 'adjustment')
  ),
  -- нарахування додають кредити, списання за генерацію і згоряння — віднімають
  constraint credit_ledger_sign_check check (
    (reason in ('subscription_grant', 'topup', 'refund') and delta > 0)
    or (reason in ('generation_charge', 'expiry') and delta < 0)
    or reason = 'adjustment'
  ),
  constraint credit_ledger_balance_after_check check (balance_after >= 0)
);

comment on table public.credit_ledger is 'Журнал руху кредитів. Рядки тільки додаються; залишок — сума delta.';

create index if not exists credit_ledger_workspace_created_idx
  on public.credit_ledger (workspace_id, created_at desc);

-- захист від повторного нарахування за той самий платіж або період
create unique index if not exists credit_ledger_topup_payment_key
  on public.credit_ledger (payment_id)
  where reason = 'topup';

create unique index if not exists credit_ledger_subscription_grant_key
  on public.credit_ledger (subscription_id)
  where reason = 'subscription_grant';

-- Оновлює залишок перед записом операції. UPDATE блокує рядок залишку, тому два
-- одночасні списання виконуються по черзі, а обмеження balance >= 0 не дає піти в мінус.
create or replace function public.apply_credit_ledger_entry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
begin
  insert into public.credit_balances (workspace_id, balance)
  values (new.workspace_id, 0)
  on conflict (workspace_id) do nothing;

  select balance into v_balance
  from public.credit_balances
  where workspace_id = new.workspace_id
  for update;

  if v_balance + new.delta < 0 then
    raise exception 'insufficient_credits'
      using errcode = 'P0001',
            detail = format('balance %s, requested %s', v_balance, -new.delta);
  end if;

  update public.credit_balances
  set balance = v_balance + new.delta,
      updated_at = now()
  where workspace_id = new.workspace_id;

  new.balance_after := v_balance + new.delta;
  return new;
end;
$$;

drop trigger if exists credit_ledger_apply_entry on public.credit_ledger;
create trigger credit_ledger_apply_entry
before insert on public.credit_ledger
for each row
execute function public.apply_credit_ledger_entry();

-- Журнал не редагується. Дозволено тільки обнулення посилань, коли видаляється
-- пов'язаний платіж чи підписка, і каскадне видалення разом із простором.
create or replace function public.protect_credit_ledger()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
      or new.workspace_id is distinct from old.workspace_id
      or new.delta is distinct from old.delta
      or new.reason is distinct from old.reason
      or new.balance_after is distinct from old.balance_after
      or new.created_at is distinct from old.created_at then
      raise exception 'credit_ledger is append-only' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if exists (select 1 from public.workspaces where id = old.workspace_id) then
    raise exception 'credit_ledger is append-only' using errcode = 'P0001';
  end if;
  return old;
end;
$$;

drop trigger if exists credit_ledger_protect on public.credit_ledger;
create trigger credit_ledger_protect
before update or delete on public.credit_ledger
for each row
execute function public.protect_credit_ledger();

-- Нарахування кредитів: підписка, докупівля, повернення, ручне коригування.
create or replace function public.grant_credits(
  p_workspace_id uuid,
  p_amount integer,
  p_reason text,
  p_subscription_id uuid default null,
  p_payment_id uuid default null,
  p_note text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;

  if p_reason not in ('subscription_grant', 'topup', 'refund', 'adjustment') then
    raise exception 'unsupported grant reason: %', p_reason using errcode = '22023';
  end if;

  insert into public.credit_ledger (workspace_id, delta, reason, balance_after, subscription_id, payment_id, note)
  values (p_workspace_id, p_amount, p_reason, 0, p_subscription_id, p_payment_id, p_note)
  returning balance_after into v_balance;

  return v_balance;
end;
$$;

-- Списання кредитів. Якщо залишку не вистачає, операція відхиляється помилкою insufficient_credits.
create or replace function public.spend_credits(
  p_workspace_id uuid,
  p_amount integer,
  p_reason text default 'generation_charge',
  p_note text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;

  if p_reason not in ('generation_charge', 'expiry', 'adjustment') then
    raise exception 'unsupported spend reason: %', p_reason using errcode = '22023';
  end if;

  insert into public.credit_ledger (workspace_id, delta, reason, balance_after, note)
  values (p_workspace_id, -p_amount, p_reason, 0, p_note)
  returning balance_after into v_balance;

  return v_balance;
end;
$$;

-- Ці функції викликає тільки серверний код (edge-функції) із сервісним ключем.
revoke execute on function public.grant_credits(uuid, integer, text, uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.spend_credits(uuid, integer, text, text) from public, anon, authenticated;
revoke execute on function public.apply_credit_ledger_entry() from public, anon, authenticated;
revoke execute on function public.protect_credit_ledger() from public, anon, authenticated;
grant execute on function public.grant_credits(uuid, integer, text, uuid, uuid, text) to service_role;
grant execute on function public.spend_credits(uuid, integer, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Доступ
-- ---------------------------------------------------------------------------

alter table public.plans enable row level security;
alter table public.credit_packs enable row level security;
alter table public.subscriptions enable row level security;
alter table public.credit_balances enable row level security;
alter table public.credit_ledger enable row level security;

-- Клієнт ці таблиці тільки читає; усі зміни робить сервер.
revoke insert, update, delete, truncate on public.plans from anon, authenticated;
revoke insert, update, delete, truncate on public.credit_packs from anon, authenticated;
revoke insert, update, delete, truncate on public.subscriptions from anon, authenticated;
revoke insert, update, delete, truncate on public.credit_balances from anon, authenticated;
revoke insert, update, delete, truncate on public.credit_ledger from anon, authenticated;
revoke all on public.subscriptions, public.credit_balances, public.credit_ledger from anon;

drop policy if exists plans_public_read on public.plans;
create policy plans_public_read on public.plans
for select to anon, authenticated
using (is_active);

drop policy if exists credit_packs_public_read on public.credit_packs;
create policy credit_packs_public_read on public.credit_packs
for select to anon, authenticated
using (is_active);

drop policy if exists subscriptions_member_read on public.subscriptions;
create policy subscriptions_member_read on public.subscriptions
for select to authenticated
using (public.can_access_workspace(workspace_id));

drop policy if exists credit_balances_member_read on public.credit_balances;
create policy credit_balances_member_read on public.credit_balances
for select to authenticated
using (public.can_access_workspace(workspace_id));

drop policy if exists credit_ledger_member_read on public.credit_ledger;
create policy credit_ledger_member_read on public.credit_ledger
for select to authenticated
using (public.can_access_workspace(workspace_id));

-- ---------------------------------------------------------------------------
-- Початкові дані
-- ---------------------------------------------------------------------------

insert into public.plans (code, name, workspace_type, price_minor, included_credits, seat_limit, brand_limit, sort_order)
values
  ('solo_basic', 'Solo Basic', 'personal', 14900, 0, 1, 1, 10),
  ('solo_pro', 'Solo Pro', 'personal', 39900, 500, 1, 5, 20),
  ('team_basic', 'Team Basic', 'team', 59900, 0, 5, 3, 30),
  ('team_pro', 'Team Pro', 'team', 149900, 2000, 15, null, 40)
on conflict (code) do nothing;

insert into public.credit_packs (code, name, credits, price_minor, sort_order)
values
  ('credits_200', '200 кредитів', 200, 9900, 10),
  ('credits_600', '600 кредитів', 600, 24900, 20),
  ('credits_2000', '2000 кредитів', 2000, 69900, 30)
on conflict (code) do nothing;

-- Чинні простори отримують базовий план свого типу на перший період,
-- щоб у кожного активного простору була підписка.
insert into public.subscriptions (workspace_id, plan_code, status, period_start, period_end)
select w.id,
       case when w.type = 'team' then 'team_basic' else 'solo_basic' end,
       'active',
       now(),
       now() + interval '30 days'
from public.workspaces w
where w.status = 'active'
  and not exists (
    select 1 from public.subscriptions s where s.workspace_id = w.id
  );
