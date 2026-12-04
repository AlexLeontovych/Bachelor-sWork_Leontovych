-- Аудит 28.11.2026: C-1, C-3, C-4, M-3.
--
-- Проблема: усі функції схеми public за замовчуванням доступні ролям anon та
-- authenticated через /rest/v1/rpc. Кілька службових функцій при цьому
-- не перевіряють, хто їх викликає, і дозволяють:
--   * активувати оплату простору без платежу (activate_workspace_payment);
--   * прийняти запрошення, надіслане на чужий email (claim_pending_workspace_invites);
--   * надіслати будь-кому сповіщення з довільним текстом (insert_project_notification);
--   * безкоштовно створити платний простір (create_test_workspace_payment).
--
-- Рішення: службові функції лишаються доступними тільки ролі service_role
-- (edge-функції) та власнику бази (тригери з security definer). Тестова оплата
-- лишається доступною клієнту, але працює лише при увімкненому прапорці.

begin;

-- 1. Налаштування середовища. Політик RLS немає навмисно: таблицю читають лише
--    функції з security definer та service_role.
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

revoke all on table public.app_settings from anon, authenticated;

insert into public.app_settings (key, value, description)
values (
  'enable_test_payments',
  'false'::jsonb,
  'Дозволяє RPC create_test_workspace_payment. Вмикати лише на середовищі розробки.'
)
on conflict (key) do nothing;

-- 2. Тестова оплата перевіряє прапорець.
create or replace function public.create_test_workspace_payment(p_plan_type text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  normalized_plan_type text := lower(trim(coalesce(p_plan_type, '')));
  profile_record public.profiles%rowtype;
  existing_workspace public.workspaces%rowtype;
  payment_record public.workspace_payments%rowtype;
  activated_workspace_id uuid;
  test_provider_order_id text;
  test_workspace_name text;
  test_amount_minor integer;
begin
  if current_user_id is null then
    raise exception 'Authentication is required to create a test payment.';
  end if;

  -- Тестова оплата активує платний простір без грошей, тому за замовчуванням вимкнена.
  -- Вмикається явно у public.app_settings лише на середовищі розробки.
  if not coalesce(
    (select value = 'true'::jsonb from public.app_settings where key = 'enable_test_payments'),
    false
  ) then
    raise exception 'Test payments are disabled in this environment.';
  end if;

  if normalized_plan_type not in ('personal', 'team') then
    raise exception 'Unsupported workspace plan type.';
  end if;

  select *
  into profile_record
  from public.profiles
  where id = current_user_id;

  if not found then
    raise exception 'Profile record was not found.';
  end if;

  select *
  into existing_workspace
  from public.workspaces
  where owner_user_id = current_user_id
    and type = normalized_plan_type
    and status <> 'archived'
  order by created_at asc
  limit 1;

  if found then
    if normalized_plan_type = 'team' then
      raise exception 'You already have an active corporate workspace.';
    end if;

    raise exception 'You already have an active solo workspace.';
  end if;

  test_amount_minor := case
    when normalized_plan_type = 'team' then 200
    else 100
  end;
  test_workspace_name := coalesce(
    nullif(trim(profile_record.full_name), ''),
    split_part(profile_record.email, '@', 1),
    'Creative Studio'
  ) || case
    when normalized_plan_type = 'team' then ' corporate workspace'
    else ' workspace'
  end;
  test_provider_order_id := 'test-workspace-' || normalized_plan_type || '-' || extract(epoch from clock_timestamp())::bigint || '-' || gen_random_uuid()::text;

  insert into public.workspace_payments (
    user_id,
    workspace_id,
    workspace_name,
    plan_type,
    amount_minor,
    currency,
    provider,
    provider_order_id,
    provider_payment_id,
    status,
    checkout_url,
    raw_request,
    raw_response,
    paid_at
  )
  values (
    current_user_id,
    null,
    test_workspace_name,
    normalized_plan_type,
    test_amount_minor,
    'UAH',
    'monobank',
    test_provider_order_id,
    test_provider_order_id,
    'processing',
    null,
    jsonb_build_object('testPayment', true, 'source', 'rpc'),
    jsonb_build_object('testPayment', true, 'status', 'paid', 'source', 'rpc'),
    now()
  )
  returning * into payment_record;

  activated_workspace_id := public.activate_workspace_payment(
    payment_record.id,
    test_provider_order_id,
    jsonb_build_object(
      'testPayment', true,
      'status', 'paid',
      'source', 'rpc',
      'activatedAt', now()
    )
  );

  return jsonb_build_object(
    'workspaceId', activated_workspace_id,
    'orderId', test_provider_order_id,
    'paymentId', payment_record.id
  );
end;
$$;

-- 3. Службові функції недоступні через API для anon та authenticated.
--    Цикл за іменем не залежить від точної сигнатури функції в конкретній базі.
do $$
declare
  internal_function record;
begin
  for internal_function in
    select p.oid::regprocedure as signature
    from pg_proc as p
    join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any (array[
        'activate_workspace_payment',
        'claim_pending_workspace_invites',
        'insert_project_notification',
        'insert_workspace_invite_notification'
      ])
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', internal_function.signature);
    execute format('grant execute on function %s to service_role', internal_function.signature);
  end loop;
end;
$$;

-- 4. Тестова оплата: лише для авторизованих (і лише при увімкненому прапорці).
revoke execute on function public.create_test_workspace_payment(text) from public, anon;
grant execute on function public.create_test_workspace_payment(text) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
