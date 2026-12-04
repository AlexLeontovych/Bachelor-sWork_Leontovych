-- Експерименти з варіантами креативів (алгоритми «багаторукого бандита») і події показів.
--
-- Сирі події лежать у creative_events. Лічильники в experiment_arms — це накопичений
-- підсумок тих самих подій: його оновлює тригер, щоб вибір варіанта не рахував події щоразу.

create table if not exists public.experiments (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  segment_id uuid references public.audience_segments(id) on delete set null,
  name text not null,
  algorithm text not null default 'thompson_sampling',
  goal_metric text not null default 'ctr',
  epsilon numeric(4, 3),
  status text not null default 'draft',
  started_at timestamptz,
  ended_at timestamptz,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint experiments_name_not_blank check (char_length(btrim(name)) between 1 and 160),
  constraint experiments_algorithm_check check (algorithm in ('thompson_sampling', 'epsilon_greedy', 'ucb1')),
  constraint experiments_goal_metric_check check (goal_metric in ('ctr', 'conversion_rate')),
  -- epsilon задається тільки для epsilon-greedy
  constraint experiments_epsilon_check check (
    (algorithm = 'epsilon_greedy' and epsilon is not null and epsilon > 0 and epsilon < 1)
    or (algorithm <> 'epsilon_greedy' and epsilon is null)
  ),
  constraint experiments_status_check check (status in ('draft', 'running', 'paused', 'completed')),
  constraint experiments_dates_check check (ended_at is null or (started_at is not null and ended_at >= started_at)),
  constraint experiments_started_check check (status = 'draft' or started_at is not null)
);

comment on table public.experiments is 'Експеримент, що розподіляє покази між варіантами креативу і шукає найкращий.';

create index if not exists experiments_campaign_idx on public.experiments (campaign_id, created_at desc);
create index if not exists experiments_segment_idx on public.experiments (segment_id) where segment_id is not null;

drop trigger if exists set_experiments_updated_at on public.experiments;
create trigger set_experiments_updated_at
before update on public.experiments
for each row
execute function public.set_row_updated_at();

create table if not exists public.experiment_arms (
  id uuid primary key default gen_random_uuid(),
  experiment_id uuid not null references public.experiments(id) on delete cascade,
  variant_id uuid not null references public.creative_variants(id) on delete cascade,
  is_active boolean not null default true,
  impressions integer not null default 0,
  clicks integer not null default 0,
  conversions integer not null default 0,
  created_at timestamptz not null default now(),
  constraint experiment_arms_experiment_variant_key unique (experiment_id, variant_id),
  constraint experiment_arms_counters_check check (
    impressions >= 0 and clicks >= 0 and conversions >= 0
    and clicks <= impressions and conversions <= impressions
  )
);

comment on table public.experiment_arms is 'Варіант креативу в експерименті («рука» бандита) з накопиченими лічильниками подій.';

create index if not exists experiment_arms_variant_idx on public.experiment_arms (variant_id);

alter table public.experiments
  add column if not exists winner_arm_id uuid references public.experiment_arms(id) on delete set null;

create table if not exists public.creative_events (
  id bigint generated always as identity primary key,
  arm_id uuid not null references public.experiment_arms(id) on delete cascade,
  event_type text not null,
  session_id text,
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  constraint creative_events_type_check check (event_type in ('impression', 'click', 'conversion')),
  constraint creative_events_metadata_is_object check (jsonb_typeof(metadata) = 'object')
);

comment on table public.creative_events is 'Сирі події: показ, клік, конверсія варіанта в експерименті.';

create index if not exists creative_events_arm_time_idx on public.creative_events (arm_id, occurred_at desc);
-- події додаються за зростанням часу, тому для вибірок за періодом достатньо компактного BRIN
create index if not exists creative_events_occurred_brin on public.creative_events using brin (occurred_at);

-- Чи має поточний користувач доступ до експерименту / руки.
create or replace function public.can_access_experiment(p_experiment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.experiments e
    where e.id = p_experiment_id
      and public.can_access_campaign(e.campaign_id)
  )
$$;

create or replace function public.can_access_experiment_arm(p_arm_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.experiment_arms a
    where a.id = p_arm_id
      and public.can_access_experiment(a.experiment_id)
  )
$$;

revoke execute on function public.can_access_experiment(uuid) from public, anon;
revoke execute on function public.can_access_experiment_arm(uuid) from public, anon;
grant execute on function public.can_access_experiment(uuid) to authenticated, service_role;
grant execute on function public.can_access_experiment_arm(uuid) to authenticated, service_role;

-- Варіант у руці має належати кампанії експерименту.
create or replace function public.validate_experiment_arm()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.experiments e
    join public.creative_variants v on v.campaign_id = e.campaign_id
    where e.id = new.experiment_id
      and v.id = new.variant_id
  ) then
    raise exception 'variant does not belong to the campaign of the experiment' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists experiment_arms_validate on public.experiment_arms;
create trigger experiment_arms_validate
before insert or update of experiment_id, variant_id on public.experiment_arms
for each row
execute function public.validate_experiment_arm();

-- Подію приймаємо лише для запущеного експерименту й активної руки, після чого оновлюємо лічильники.
create or replace function public.apply_creative_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_is_active boolean;
begin
  select e.status, a.is_active
  into v_status, v_is_active
  from public.experiment_arms a
  join public.experiments e on e.id = a.experiment_id
  where a.id = new.arm_id
  for update of a;

  if v_status is distinct from 'running' or not v_is_active then
    raise exception 'experiment is not running or the arm is inactive' using errcode = 'P0001';
  end if;

  update public.experiment_arms
  set impressions = impressions + (new.event_type = 'impression')::integer,
      clicks = clicks + (new.event_type = 'click')::integer,
      conversions = conversions + (new.event_type = 'conversion')::integer
  where id = new.arm_id;

  return new;
end;
$$;

drop trigger if exists creative_events_apply on public.creative_events;
create trigger creative_events_apply
before insert on public.creative_events
for each row
execute function public.apply_creative_event();

-- Єдина точка запису події; викликає сервер (edge-функція показу креативів).
create or replace function public.record_creative_event(
  p_arm_id uuid,
  p_event_type text,
  p_session_id text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  insert into public.creative_events (arm_id, event_type, session_id, metadata)
  values (p_arm_id, p_event_type, p_session_id, coalesce(p_metadata, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.record_creative_event(uuid, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.apply_creative_event() from public, anon, authenticated;
revoke execute on function public.validate_experiment_arm() from public, anon, authenticated;
grant execute on function public.record_creative_event(uuid, text, text, jsonb) to service_role;

-- Показники руки для алгоритмів: частка успіхів і параметри бета-розподілу
-- (апріорний розподіл Beta(1, 1), успіх — подія цільової метрики експерименту).
create or replace view public.experiment_arm_stats
with (security_invoker = true)
as
select a.id as arm_id,
       a.experiment_id,
       a.variant_id,
       a.is_active,
       a.impressions,
       a.clicks,
       a.conversions,
       case when a.impressions > 0 then round(a.clicks::numeric / a.impressions, 4) end as ctr,
       case when a.impressions > 0 then round(a.conversions::numeric / a.impressions, 4) end as conversion_rate,
       1 + case when e.goal_metric = 'ctr' then a.clicks else a.conversions end as beta_alpha,
       1 + a.impressions - case when e.goal_metric = 'ctr' then a.clicks else a.conversions end as beta_beta
from public.experiment_arms a
join public.experiments e on e.id = a.experiment_id;

comment on view public.experiment_arm_stats is 'CTR, конверсія та параметри бета-розподілу для кожної руки експерименту.';

-- Події за днями — для графіків аналітики.
create or replace view public.creative_daily_stats
with (security_invoker = true)
as
select ev.arm_id,
       (ev.occurred_at at time zone 'utc')::date as day,
       count(*) filter (where ev.event_type = 'impression')::integer as impressions,
       count(*) filter (where ev.event_type = 'click')::integer as clicks,
       count(*) filter (where ev.event_type = 'conversion')::integer as conversions
from public.creative_events ev
group by ev.arm_id, (ev.occurred_at at time zone 'utc')::date;

comment on view public.creative_daily_stats is 'Кількість показів, кліків і конверсій руки за кожен день (UTC).';

revoke all on public.experiment_arm_stats, public.creative_daily_stats from anon;

-- ---------------------------------------------------------------------------
-- Доступ
-- ---------------------------------------------------------------------------

alter table public.experiments enable row level security;
alter table public.experiment_arms enable row level security;
alter table public.creative_events enable row level security;

revoke all on public.experiments, public.experiment_arms, public.creative_events from anon;

-- Лічильники руки змінює тільки тригер подій: клієнту дозволено оновлювати лише is_active.
revoke update on public.experiment_arms from authenticated;
grant update (is_active) on public.experiment_arms to authenticated;

-- Події клієнт лише читає.
revoke insert, update, delete, truncate on public.creative_events from authenticated;

drop policy if exists experiments_member_all on public.experiments;
create policy experiments_member_all on public.experiments
for all to authenticated
using (public.can_access_campaign(campaign_id))
with check (public.can_access_campaign(campaign_id));

drop policy if exists experiment_arms_member_read on public.experiment_arms;
create policy experiment_arms_member_read on public.experiment_arms
for select to authenticated
using (public.can_access_experiment(experiment_id));

-- Нова рука завжди починає з нульових лічильників.
drop policy if exists experiment_arms_member_insert on public.experiment_arms;
create policy experiment_arms_member_insert on public.experiment_arms
for insert to authenticated
with check (
  public.can_access_experiment(experiment_id)
  and impressions = 0
  and clicks = 0
  and conversions = 0
);

drop policy if exists experiment_arms_member_update on public.experiment_arms;
create policy experiment_arms_member_update on public.experiment_arms
for update to authenticated
using (public.can_access_experiment(experiment_id))
with check (public.can_access_experiment(experiment_id));

drop policy if exists experiment_arms_member_delete on public.experiment_arms;
create policy experiment_arms_member_delete on public.experiment_arms
for delete to authenticated
using (public.can_access_experiment(experiment_id));

drop policy if exists creative_events_member_read on public.creative_events;
create policy creative_events_member_read on public.creative_events
for select to authenticated
using (public.can_access_experiment_arm(arm_id));
