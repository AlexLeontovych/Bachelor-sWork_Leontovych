-- Оплата тарифного плану та докупівля кредитів.
--
-- Платіж готує prepare_billing_payment: сума береться з каталогу, а не від клієнта.
-- Після підтвердження банком apply_billing_payment відкриває новий період підписки
-- або зараховує кредити. Повторний виклик для того самого платежу нічого не змінює.

-- Готує платіж у стані pending. Платити за простір може лише його власник.
create or replace function public.prepare_billing_payment(
  p_user_id uuid,
  p_workspace_id uuid,
  p_purpose text,
  p_code text,
  p_provider_order_id text
)
returns public.workspace_payments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_workspace public.workspaces%rowtype;
  v_plan public.plans%rowtype;
  v_pack public.credit_packs%rowtype;
  v_amount integer;
  v_currency text;
  v_payment public.workspace_payments%rowtype;
begin
  select * into v_workspace from public.workspaces where id = p_workspace_id;
  if not found or v_workspace.status <> 'active' then
    raise exception 'workspace_not_found' using errcode = 'P0002';
  end if;

  if not public.is_workspace_owner(p_workspace_id, p_user_id) then
    raise exception 'only_owner_can_pay' using errcode = '42501';
  end if;

  if p_purpose = 'subscription' then
    select * into v_plan from public.plans where code = p_code and is_active;
    if not found then
      raise exception 'plan_not_found' using errcode = 'P0002';
    end if;
    if v_plan.workspace_type <> v_workspace.type then
      raise exception 'plan_does_not_match_workspace_type' using errcode = '22023';
    end if;
    v_amount := v_plan.price_minor;
    v_currency := v_plan.currency;
  elsif p_purpose = 'credit_topup' then
    select * into v_pack from public.credit_packs where code = p_code and is_active;
    if not found then
      raise exception 'credit_pack_not_found' using errcode = 'P0002';
    end if;
    v_amount := v_pack.price_minor;
    v_currency := v_pack.currency;
  else
    raise exception 'unsupported_purpose' using errcode = '22023';
  end if;

  insert into public.workspace_payments (
    user_id, workspace_id, workspace_name, plan_type, amount_minor, currency,
    provider, provider_order_id, status, purpose, plan_code, credit_pack_code
  )
  values (
    p_user_id, v_workspace.id, v_workspace.name, v_workspace.type, v_amount, v_currency,
    'monobank', p_provider_order_id, 'pending', p_purpose,
    case when p_purpose = 'subscription' then p_code end,
    case when p_purpose = 'credit_topup' then p_code end
  )
  returning * into v_payment;

  return v_payment;
end;
$$;

-- Застосовує оплачений платіж.
--
-- Підписка: якщо простір продовжує той самий план до завершення періоду, невикористані дні
-- додаються до нового періоду. При зміні плану новий період починається одразу, а залишок
-- старого згорає. Кредити з попередніх періодів не згорають.
create or replace function public.apply_billing_payment(
  p_payment_id uuid,
  p_provider_payment_id text default null,
  p_raw_response jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.workspace_payments%rowtype;
  v_workspace_type text;
  v_plan public.plans%rowtype;
  v_pack public.credit_packs%rowtype;
  v_current public.subscriptions%rowtype;
  v_period_base timestamptz := now();
  v_subscription_id uuid;
  v_already_applied boolean := false;
begin
  select * into v_payment from public.workspace_payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  if v_payment.purpose not in ('subscription', 'credit_topup') or v_payment.workspace_id is null then
    raise exception 'not_a_billing_payment' using errcode = '22023';
  end if;

  if v_payment.status = 'paid' then
    v_already_applied := true;
    select id into v_subscription_id from public.subscriptions where payment_id = v_payment.id;
  elsif v_payment.purpose = 'subscription' then
    select * into v_plan from public.plans where code = v_payment.plan_code;
    select type into v_workspace_type from public.workspaces where id = v_payment.workspace_id;
    if v_plan.workspace_type is distinct from v_workspace_type then
      raise exception 'plan_does_not_match_workspace_type' using errcode = '22023';
    end if;

    select * into v_current
    from public.subscriptions
    where workspace_id = v_payment.workspace_id and status = 'active'
    for update;

    if found then
      if v_current.plan_code = v_plan.code and v_current.period_end > now() then
        v_period_base := v_current.period_end;
      end if;
      update public.subscriptions
      set status = case
        when v_current.plan_code <> v_plan.code and v_current.period_end > now() then 'cancelled'
        else 'expired'
      end
      where id = v_current.id;
    end if;

    insert into public.subscriptions (workspace_id, plan_code, status, period_start, period_end, payment_id)
    values (
      v_payment.workspace_id, v_plan.code, 'active', now(),
      v_period_base + make_interval(days => v_plan.period_days), v_payment.id
    )
    returning id into v_subscription_id;

    if v_plan.included_credits > 0 then
      insert into public.credit_ledger (workspace_id, delta, reason, balance_after, subscription_id, payment_id, note, created_by)
      values (
        v_payment.workspace_id, v_plan.included_credits, 'subscription_grant', 0,
        v_subscription_id, v_payment.id, v_plan.name, v_payment.user_id
      );
    end if;
  else
    select * into v_pack from public.credit_packs where code = v_payment.credit_pack_code;
    insert into public.credit_ledger (workspace_id, delta, reason, balance_after, payment_id, note, created_by)
    values (v_payment.workspace_id, v_pack.credits, 'topup', 0, v_payment.id, v_pack.name, v_payment.user_id);
  end if;

  if not v_already_applied then
    update public.workspace_payments
    set status = 'paid',
        paid_at = now(),
        provider_payment_id = coalesce(p_provider_payment_id, provider_payment_id),
        raw_response = coalesce(p_raw_response, raw_response)
    where id = v_payment.id;
  end if;

  return jsonb_build_object(
    'paymentId', v_payment.id,
    'purpose', v_payment.purpose,
    'workspaceId', v_payment.workspace_id,
    'subscriptionId', v_subscription_id,
    'alreadyApplied', v_already_applied,
    'creditBalance', coalesce((select balance from public.credit_balances where workspace_id = v_payment.workspace_id), 0)
  );
end;
$$;

-- Тестова оплата без грошей — для розробки та демонстрації. Працює лише при увімкненому
-- прапорці enable_test_payments у app_settings; на робочому середовищі він вимкнений.
create or replace function public.create_test_billing_payment(
  p_workspace_id uuid,
  p_purpose text,
  p_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_payment public.workspace_payments%rowtype;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  if not coalesce(
    (select value = 'true'::jsonb from public.app_settings where key = 'enable_test_payments'),
    false
  ) then
    raise exception 'test_payments_disabled' using errcode = '42501';
  end if;

  v_payment := public.prepare_billing_payment(
    v_user_id, p_workspace_id, p_purpose, p_code, 'test-billing-' || gen_random_uuid()::text
  );

  return public.apply_billing_payment(v_payment.id, 'test', jsonb_build_object('test', true));
end;
$$;

revoke execute on function public.prepare_billing_payment(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.apply_billing_payment(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.create_test_billing_payment(uuid, text, text) from public, anon;
grant execute on function public.prepare_billing_payment(uuid, uuid, text, text, text) to service_role;
grant execute on function public.apply_billing_payment(uuid, text, jsonb) to service_role;
grant execute on function public.create_test_billing_payment(uuid, text, text) to authenticated, service_role;
