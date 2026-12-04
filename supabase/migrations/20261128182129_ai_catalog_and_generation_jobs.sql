-- Каталог AI-провайдерів і моделей, доступ планів до моделей, версії промптів
-- та журнал завдань генерації.
--
-- Ключі провайдерів у базі не зберігаються: вони лежать у секретах edge-функції (AI-шлюзу).
-- Клієнт читає каталог і свої завдання, а створює та оновлює завдання тільки шлюз.

create table if not exists public.ai_providers (
  code text primary key,
  name text not null,
  website_url text,
  is_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  constraint ai_providers_code_format check (code ~ '^[a-z][a-z0-9_]{1,30}$')
);

comment on table public.ai_providers is 'Постачальники AI-моделей, до яких звертається шлюз.';

create table if not exists public.ai_models (
  id uuid primary key default gen_random_uuid(),
  provider_code text not null references public.ai_providers(code) on delete restrict,
  code text not null,
  name text not null,
  modality text not null,
  tier text not null default 'free',
  credits_per_request integer not null default 0,
  embedding_dimensions integer,
  is_enabled boolean not null default true,
  sort_order smallint not null default 0,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint ai_models_provider_code_key unique (provider_code, code),
  constraint ai_models_modality_check check (modality in ('text', 'image', 'embedding')),
  constraint ai_models_tier_check check (tier in ('free', 'paid')),
  constraint ai_models_credits_check check (credits_per_request >= 0),
  -- безкоштовна модель кредитів не коштує, платна коштує хоча б один
  constraint ai_models_tier_cost_check check (
    (tier = 'free' and credits_per_request = 0) or (tier = 'paid' and credits_per_request > 0)
  ),
  constraint ai_models_embedding_dimensions_check check (
    (modality = 'embedding') = (embedding_dimensions is not null)
  ),
  constraint ai_models_config_is_object check (jsonb_typeof(config) = 'object')
);

comment on table public.ai_models is 'Моделі провайдерів: що генерують, платні чи безкоштовні та скільки кредитів коштує один запит.';
comment on column public.ai_models.code is 'Ідентифікатор моделі в API провайдера.';

create index if not exists ai_models_modality_idx on public.ai_models (modality) where is_enabled;

-- Які моделі доступні на якому плані (зв'язок багато-до-багатьох).
create table if not exists public.plan_model_access (
  plan_code text not null references public.plans(code) on delete cascade,
  model_id uuid not null references public.ai_models(id) on delete cascade,
  daily_request_limit integer,
  created_at timestamptz not null default now(),
  primary key (plan_code, model_id),
  constraint plan_model_access_daily_limit_check check (daily_request_limit is null or daily_request_limit > 0)
);

comment on table public.plan_model_access is 'Доступ плану до моделі та добовий ліміт запитів (для безкоштовних моделей).';

create index if not exists plan_model_access_model_idx on public.plan_model_access (model_id);

-- Версії промптів. Завдання посилається на конкретну версію, тому результат можна відтворити.
create table if not exists public.prompt_templates (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  version integer not null default 1,
  purpose text not null,
  system_prompt text,
  user_prompt text not null,
  output_schema jsonb,
  is_active boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint prompt_templates_code_version_key unique (code, version),
  constraint prompt_templates_code_format check (code ~ '^[a-z][a-z0-9_]{2,60}$'),
  constraint prompt_templates_version_check check (version > 0),
  constraint prompt_templates_purpose_check check (
    purpose in ('copy', 'image_prompt', 'layout', 'variation', 'personalization', 'critique')
  )
);

comment on table public.prompt_templates is 'Шаблони промптів із версіями. Активною може бути лише одна версія шаблону.';

create unique index if not exists prompt_templates_one_active_per_code
  on public.prompt_templates (code)
  where is_active;

create table if not exists public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  requested_by uuid references public.profiles(id) on delete set null,
  model_id uuid not null references public.ai_models(id) on delete restrict,
  prompt_template_id uuid references public.prompt_templates(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  kind text not null,
  status text not null default 'queued',
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  error_code text,
  error_message text,
  input_tokens integer,
  output_tokens integer,
  credits_charged integer not null default 0,
  latency_ms integer,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint generation_jobs_kind_check check (
    kind in ('copy', 'image', 'layout', 'variation', 'personalization', 'critique', 'embedding')
  ),
  constraint generation_jobs_status_check check (
    status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')
  ),
  constraint generation_jobs_credits_check check (credits_charged >= 0),
  constraint generation_jobs_tokens_check check (
    (input_tokens is null or input_tokens >= 0) and (output_tokens is null or output_tokens >= 0)
  ),
  constraint generation_jobs_latency_check check (latency_ms is null or latency_ms >= 0),
  -- час завершення є тоді й тільки тоді, коли завдання в кінцевому стані
  constraint generation_jobs_finished_check check (
    (finished_at is not null) = (status in ('succeeded', 'failed', 'cancelled'))
  ),
  constraint generation_jobs_error_check check (status = 'failed' or error_code is null),
  constraint generation_jobs_input_is_object check (jsonb_typeof(input) = 'object')
);

comment on table public.generation_jobs is 'Кожен запит до AI-моделі: хто просив, яка модель і промпт, результат, тривалість і вартість у кредитах.';

create index if not exists generation_jobs_workspace_created_idx
  on public.generation_jobs (workspace_id, created_at desc);

-- підрахунок добового ліміту запитів до моделі
create index if not exists generation_jobs_workspace_model_created_idx
  on public.generation_jobs (workspace_id, model_id, created_at desc);

create index if not exists generation_jobs_pending_idx
  on public.generation_jobs (created_at)
  where status in ('queued', 'running');

create index if not exists generation_jobs_project_idx
  on public.generation_jobs (project_id)
  where project_id is not null;

-- Списання кредитів прив'язується до завдання; за одне завдання списують один раз.
alter table public.credit_ledger
  add column if not exists generation_job_id uuid references public.generation_jobs(id) on delete set null;

create unique index if not exists credit_ledger_generation_charge_key
  on public.credit_ledger (generation_job_id)
  where reason = 'generation_charge';

-- Списує вартість завдання і записує її в саме завдання однією транзакцією.
create or replace function public.charge_generation_job(p_job_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_cost integer;
  v_balance integer;
begin
  select * into v_job
  from public.generation_jobs
  where id = p_job_id
  for update;

  if not found then
    raise exception 'generation job not found' using errcode = 'P0002';
  end if;

  select credits_per_request into v_cost
  from public.ai_models
  where id = v_job.model_id;

  if v_cost = 0 or v_job.credits_charged > 0 then
    select coalesce((select balance from public.credit_balances where workspace_id = v_job.workspace_id), 0)
    into v_balance;
    return v_balance;
  end if;

  insert into public.credit_ledger (workspace_id, delta, reason, balance_after, generation_job_id, created_by)
  values (v_job.workspace_id, -v_cost, 'generation_charge', 0, v_job.id, v_job.requested_by)
  returning balance_after into v_balance;

  update public.generation_jobs
  set credits_charged = v_cost
  where id = v_job.id;

  return v_balance;
end;
$$;

revoke execute on function public.charge_generation_job(uuid) from public, anon, authenticated;
grant execute on function public.charge_generation_job(uuid) to service_role;

-- Скільки запитів до моделі простір зробив за поточну добу (UTC).
create or replace function public.workspace_model_requests_today(p_workspace_id uuid, p_model_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.generation_jobs
  where workspace_id = p_workspace_id
    and model_id = p_model_id
    and status <> 'cancelled'
    and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'
$$;

revoke execute on function public.workspace_model_requests_today(uuid, uuid) from public, anon, authenticated;
grant execute on function public.workspace_model_requests_today(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Доступ
-- ---------------------------------------------------------------------------

alter table public.ai_providers enable row level security;
alter table public.ai_models enable row level security;
alter table public.plan_model_access enable row level security;
alter table public.prompt_templates enable row level security;
alter table public.generation_jobs enable row level security;

revoke insert, update, delete, truncate on public.ai_providers from anon, authenticated;
revoke insert, update, delete, truncate on public.ai_models from anon, authenticated;
revoke insert, update, delete, truncate on public.plan_model_access from anon, authenticated;
revoke all on public.prompt_templates from anon, authenticated;
revoke insert, update, delete, truncate on public.generation_jobs from anon, authenticated;
revoke all on public.generation_jobs from anon;

drop policy if exists ai_providers_public_read on public.ai_providers;
create policy ai_providers_public_read on public.ai_providers
for select to anon, authenticated
using (is_enabled);

drop policy if exists ai_models_public_read on public.ai_models;
create policy ai_models_public_read on public.ai_models
for select to anon, authenticated
using (is_enabled);

drop policy if exists plan_model_access_public_read on public.plan_model_access;
create policy plan_model_access_public_read on public.plan_model_access
for select to anon, authenticated
using (true);

drop policy if exists generation_jobs_member_read on public.generation_jobs;
create policy generation_jobs_member_read on public.generation_jobs
for select to authenticated
using (public.can_access_workspace(workspace_id));

-- ---------------------------------------------------------------------------
-- Початкові дані: тільки провайдери. Моделі додаються разом з AI-шлюзом,
-- коли їхні ідентифікатори та ліміти звірені з документацією провайдерів.
-- ---------------------------------------------------------------------------

insert into public.ai_providers (code, name, website_url)
values
  ('google', 'Google Gemini API', 'https://ai.google.dev'),
  ('groq', 'Groq', 'https://groq.com'),
  ('pollinations', 'Pollinations', 'https://pollinations.ai'),
  ('anthropic', 'Anthropic', 'https://www.anthropic.com')
on conflict (code) do nothing;
