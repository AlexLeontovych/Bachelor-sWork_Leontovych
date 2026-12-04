-- Аналітичні подання: підсумки за днями, які читає сторінка аналітики.
--
-- Подання рахують на боці бази, тому клієнт отримує десятки рядків підсумку замість
-- тисяч сирих подій. Усі подання виконуються з правами того, хто читає
-- (security_invoker), тож політики доступу базових таблиць діють і тут.
-- День — це доба за UTC.

-- ---------------------------------------------------------------------------
-- Запити до AI за днями, моделями та видами завдань
-- ---------------------------------------------------------------------------

create or replace view public.generation_daily_stats
with (security_invoker = true)
as
select j.workspace_id,
       (j.created_at at time zone 'utc')::date as day,
       j.model_id,
       j.kind,
       count(*)::integer as requests,
       count(*) filter (where j.status = 'succeeded')::integer as succeeded,
       count(*) filter (where j.status = 'failed')::integer as failed,
       coalesce(sum(j.input_tokens), 0)::bigint as input_tokens,
       coalesce(sum(j.output_tokens), 0)::bigint as output_tokens,
       coalesce(sum(j.credits_charged), 0)::integer as credits_charged,
       -- сума і кількість окремо: середнє за довільний період клієнт рахує зважено, а не як середнє середніх
       coalesce(sum(j.latency_ms) filter (where j.status = 'succeeded'), 0)::bigint as latency_ms_total,
       count(j.latency_ms) filter (where j.status = 'succeeded')::integer as latency_samples
from public.generation_jobs j
group by j.workspace_id, (j.created_at at time zone 'utc')::date, j.model_id, j.kind;

comment on view public.generation_daily_stats is
  'Запити до AI за днями, моделями та видами завдань: кількість, успішні й невдалі, токени, кредити, час відповіді.';

-- ---------------------------------------------------------------------------
-- Бали оцінок за критеріями
-- ---------------------------------------------------------------------------

create or replace view public.evaluation_criterion_stats
with (security_invoker = true)
as
select c.workspace_id,
       v.campaign_id,
       v.segment_id,
       e.evaluator_type,
       (e.created_at at time zone 'utc')::date as day,
       s.criterion,
       count(*)::integer as scores,
       sum(s.score)::integer as score_total
from public.evaluation_scores s
join public.creative_evaluations e on e.id = s.evaluation_id
join public.creative_variants v on v.id = e.variant_id
join public.campaigns c on c.id = v.campaign_id
group by c.workspace_id, v.campaign_id, v.segment_id, e.evaluator_type, (e.created_at at time zone 'utc')::date, s.criterion;

comment on view public.evaluation_criterion_stats is
  'Кількість і сума балів за кожним критерієм оцінки, за днями, кампаніями та сегментами.';

-- ---------------------------------------------------------------------------
-- Експерименти: підсумок і події за днями
-- ---------------------------------------------------------------------------

create or replace view public.experiment_overview
with (security_invoker = true)
as
select x.id as experiment_id,
       c.workspace_id,
       x.campaign_id,
       c.name as campaign_name,
       x.name,
       x.status,
       x.algorithm,
       x.goal_metric,
       x.started_at,
       x.ended_at,
       count(a.id)::integer as arms,
       coalesce(sum(a.impressions), 0)::integer as impressions,
       coalesce(sum(a.clicks), 0)::integer as clicks,
       coalesce(sum(a.conversions), 0)::integer as conversions,
       wv.label as winner_label
from public.experiments x
join public.campaigns c on c.id = x.campaign_id
left join public.experiment_arms a on a.experiment_id = x.id
left join public.experiment_arms wa on wa.id = x.winner_arm_id
left join public.creative_variants wv on wv.id = wa.variant_id
group by x.id, c.workspace_id, c.name, wv.label;

comment on view public.experiment_overview is
  'Експеримент із сумарними показами, кліками, конверсіями та назвою варіанта-переможця.';

create or replace view public.experiment_daily_stats
with (security_invoker = true)
as
select c.workspace_id,
       a.experiment_id,
       (ev.occurred_at at time zone 'utc')::date as day,
       count(*) filter (where ev.event_type = 'impression')::integer as impressions,
       count(*) filter (where ev.event_type = 'click')::integer as clicks,
       count(*) filter (where ev.event_type = 'conversion')::integer as conversions
from public.creative_events ev
join public.experiment_arms a on a.id = ev.arm_id
join public.experiments x on x.id = a.experiment_id
join public.campaigns c on c.id = x.campaign_id
group by c.workspace_id, a.experiment_id, (ev.occurred_at at time zone 'utc')::date;

comment on view public.experiment_daily_stats is
  'Покази, кліки й конверсії кожного експерименту за днями.';

-- ---------------------------------------------------------------------------
-- Рух кредитів за днями
-- ---------------------------------------------------------------------------

create or replace view public.credit_daily_flow
with (security_invoker = true)
as
with daily as (
  select l.workspace_id,
         (l.created_at at time zone 'utc')::date as day,
         coalesce(sum(l.delta) filter (where l.delta > 0), 0)::integer as granted,
         coalesce(-sum(l.delta) filter (where l.delta < 0), 0)::integer as spent,
         -- залишок після останньої операції дня
         (array_agg(l.balance_after order by l.id desc))[1] as closing_balance
  from public.credit_ledger l
  group by l.workspace_id, (l.created_at at time zone 'utc')::date
)
select d.workspace_id,
       d.day,
       d.granted,
       d.spent,
       d.closing_balance,
       -- наростаючий підсумок витрат простору
       sum(d.spent) over (partition by d.workspace_id order by d.day)::integer as spent_to_date
from daily d;

comment on view public.credit_daily_flow is
  'Нарахування й витрати кредитів за днями, залишок на кінець дня і витрати наростаючим підсумком.';

revoke all on public.generation_daily_stats, public.evaluation_criterion_stats, public.experiment_overview,
  public.experiment_daily_stats, public.credit_daily_flow from anon;
grant select on public.generation_daily_stats, public.evaluation_criterion_stats, public.experiment_overview,
  public.experiment_daily_stats, public.credit_daily_flow to authenticated, service_role;
