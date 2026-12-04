-- Рекламні кампанії, сегменти аудиторії, брифи та варіанти креативів з оцінками.
--
-- Варіант креативу — це один результат генерації для пари «кампанія + сегмент».
-- Редагований документ варіанта лежить у вже наявній таблиці projects.

create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  brand_id uuid,
  name text not null,
  objective text not null default 'awareness',
  product_name text,
  product_description text,
  landing_url text,
  status text not null default 'draft',
  starts_on date,
  ends_on date,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint campaigns_name_not_blank check (char_length(btrim(name)) between 1 and 160),
  constraint campaigns_objective_check check (objective in ('awareness', 'traffic', 'conversion', 'retention')),
  constraint campaigns_status_check check (status in ('draft', 'active', 'paused', 'completed', 'archived')),
  constraint campaigns_dates_check check (ends_on is null or starts_on is null or ends_on >= starts_on),
  constraint campaigns_id_workspace_key unique (id, workspace_id),
  -- бренд кампанії має належати тому самому простору; після видалення бренду поле очищається
  constraint campaigns_brand_fkey foreign key (brand_id, workspace_id)
    references public.brands (id, workspace_id) on delete set null (brand_id)
);

comment on table public.campaigns is 'Рекламна кампанія: продукт, ціль, бренд і терміни.';

create index if not exists campaigns_workspace_idx on public.campaigns (workspace_id, created_at desc);
create index if not exists campaigns_brand_idx on public.campaigns (brand_id) where brand_id is not null;

drop trigger if exists set_campaigns_updated_at on public.campaigns;
create trigger set_campaigns_updated_at
before update on public.campaigns
for each row
execute function public.set_row_updated_at();

create table if not exists public.audience_segments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  description text,
  age_min smallint,
  age_max smallint,
  locale text,
  interests text[] not null default '{}',
  pain_points text,
  preferred_tone text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint audience_segments_name_not_blank check (char_length(btrim(name)) between 1 and 120),
  constraint audience_segments_age_check check (
    (age_min is null or age_min between 13 and 100)
    and (age_max is null or age_max between 13 and 100)
    and (age_min is null or age_max is null or age_max >= age_min)
  ),
  constraint audience_segments_locale_check check (locale is null or locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  constraint audience_segments_id_workspace_key unique (id, workspace_id)
);

comment on table public.audience_segments is 'Сегмент аудиторії, під який персоналізується креатив.';

create unique index if not exists audience_segments_workspace_name_key
  on public.audience_segments (workspace_id, lower(btrim(name)));

drop trigger if exists set_audience_segments_updated_at on public.audience_segments;
create trigger set_audience_segments_updated_at
before update on public.audience_segments
for each row
execute function public.set_row_updated_at();

-- Сегменти кампанії (багато-до-багатьох). workspace_id тут потрібен лише для того,
-- щоб складені ключі гарантували: кампанія і сегмент з одного простору.
create table if not exists public.campaign_segments (
  campaign_id uuid not null,
  segment_id uuid not null,
  workspace_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (campaign_id, segment_id),
  constraint campaign_segments_campaign_fkey foreign key (campaign_id, workspace_id)
    references public.campaigns (id, workspace_id) on delete cascade,
  constraint campaign_segments_segment_fkey foreign key (segment_id, workspace_id)
    references public.audience_segments (id, workspace_id) on delete cascade
);

comment on table public.campaign_segments is 'На які сегменти аудиторії націлена кампанія.';

create index if not exists campaign_segments_segment_idx on public.campaign_segments (segment_id);

create table if not exists public.creative_briefs (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  title text not null,
  format text not null default 'Banner',
  screen_format text not null default 'landscape',
  key_message text not null,
  call_to_action text,
  mandatory_elements text,
  restrictions text,
  variants_requested smallint not null default 3,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint creative_briefs_title_not_blank check (char_length(btrim(title)) between 1 and 160),
  constraint creative_briefs_screen_format_check check (screen_format in ('landscape', 'portrait')),
  constraint creative_briefs_key_message_not_blank check (char_length(btrim(key_message)) between 1 and 2000),
  constraint creative_briefs_variants_check check (variants_requested between 1 and 10)
);

comment on table public.creative_briefs is 'Бриф на креатив: формат, головне повідомлення, заклик до дії, обмеження.';

create index if not exists creative_briefs_campaign_idx on public.creative_briefs (campaign_id, created_at desc);

drop trigger if exists set_creative_briefs_updated_at on public.creative_briefs;
create trigger set_creative_briefs_updated_at
before update on public.creative_briefs
for each row
execute function public.set_row_updated_at();

create table if not exists public.creative_variants (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  brief_id uuid references public.creative_briefs(id) on delete set null,
  segment_id uuid references public.audience_segments(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  parent_variant_id uuid references public.creative_variants(id) on delete set null,
  generation_job_id uuid references public.generation_jobs(id) on delete set null,
  label text not null,
  headline text,
  body_text text,
  call_to_action text,
  image_prompt text,
  status text not null default 'draft',
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint creative_variants_label_not_blank check (char_length(btrim(label)) between 1 and 120),
  constraint creative_variants_status_check check (status in ('draft', 'review', 'approved', 'rejected', 'archived')),
  constraint creative_variants_not_own_parent check (parent_variant_id is null or parent_variant_id <> id)
);

comment on table public.creative_variants is 'Варіант креативу для кампанії та сегмента: тексти, промпт зображення, посилання на документ у редакторі.';
comment on column public.creative_variants.parent_variant_id is 'Варіант, з якого зроблено цю варіацію.';

-- документ редактора належить не більше ніж одному варіанту
create unique index if not exists creative_variants_project_key
  on public.creative_variants (project_id)
  where project_id is not null;

create index if not exists creative_variants_campaign_idx on public.creative_variants (campaign_id, created_at desc);
create index if not exists creative_variants_segment_idx on public.creative_variants (segment_id) where segment_id is not null;
create index if not exists creative_variants_brief_idx on public.creative_variants (brief_id) where brief_id is not null;
create index if not exists creative_variants_parent_idx on public.creative_variants (parent_variant_id) where parent_variant_id is not null;

drop trigger if exists set_creative_variants_updated_at on public.creative_variants;
create trigger set_creative_variants_updated_at
before update on public.creative_variants
for each row
execute function public.set_row_updated_at();

-- Оцінка варіанта: автоматична (LLM-суддя) або людська.
create table if not exists public.creative_evaluations (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references public.creative_variants(id) on delete cascade,
  evaluator_type text not null,
  evaluator_user_id uuid references public.profiles(id) on delete set null,
  generation_job_id uuid references public.generation_jobs(id) on delete set null,
  summary text,
  created_at timestamptz not null default now(),
  constraint creative_evaluations_evaluator_type_check check (evaluator_type in ('llm_judge', 'human')),
  constraint creative_evaluations_llm_has_no_user check (evaluator_type <> 'llm_judge' or evaluator_user_id is null)
);

comment on table public.creative_evaluations is 'Одна оцінка варіанта креативу; бали за критеріями лежать в evaluation_scores.';

create index if not exists creative_evaluations_variant_idx on public.creative_evaluations (variant_id, created_at desc);

create table if not exists public.evaluation_scores (
  evaluation_id uuid not null references public.creative_evaluations(id) on delete cascade,
  criterion text not null,
  score smallint not null,
  comment text,
  primary key (evaluation_id, criterion),
  constraint evaluation_scores_criterion_check check (
    criterion in ('relevance', 'brand_fit', 'clarity', 'cta_strength', 'originality', 'policy_safety')
  ),
  constraint evaluation_scores_score_check check (score between 1 and 5)
);

comment on table public.evaluation_scores is 'Бал від 1 до 5 за окремим критерієм у межах однієї оцінки.';

-- Завдання генерації та файли тепер можна пов'язати з кампанією і варіантом.
alter table public.generation_jobs
  add column if not exists campaign_id uuid references public.campaigns(id) on delete set null,
  add column if not exists variant_id uuid references public.creative_variants(id) on delete set null;

create index if not exists generation_jobs_campaign_idx
  on public.generation_jobs (campaign_id)
  where campaign_id is not null;

create index if not exists generation_jobs_variant_idx
  on public.generation_jobs (variant_id)
  where variant_id is not null;

alter table public.assets
  add column if not exists origin text not null default 'upload',
  add column if not exists generation_job_id uuid references public.generation_jobs(id) on delete set null;

alter table public.assets
  drop constraint if exists assets_origin_check;

alter table public.assets
  add constraint assets_origin_check check (origin in ('upload', 'generated'));

comment on column public.assets.origin is 'upload — файл завантажив користувач, generated — зображення створила AI-модель.';

-- ---------------------------------------------------------------------------
-- Перевірки доступу через ланцюжок «рядок → кампанія → простір»
-- ---------------------------------------------------------------------------

create or replace function public.can_access_campaign(p_campaign_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.campaigns c
    where c.id = p_campaign_id
      and public.can_access_workspace(c.workspace_id)
  )
$$;

create or replace function public.can_access_variant(p_variant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.creative_variants v
    join public.campaigns c on c.id = v.campaign_id
    where v.id = p_variant_id
      and public.can_access_workspace(c.workspace_id)
  )
$$;

create or replace function public.can_access_evaluation(p_evaluation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.creative_evaluations e
    where e.id = p_evaluation_id
      and public.can_access_variant(e.variant_id)
  )
$$;

revoke execute on function public.can_access_campaign(uuid) from public, anon;
revoke execute on function public.can_access_variant(uuid) from public, anon;
revoke execute on function public.can_access_evaluation(uuid) from public, anon;
grant execute on function public.can_access_campaign(uuid) to authenticated, service_role;
grant execute on function public.can_access_variant(uuid) to authenticated, service_role;
grant execute on function public.can_access_evaluation(uuid) to authenticated, service_role;

-- Середній бал варіанта за кожною оцінкою. Обчислюється запитом, а не зберігається.
create or replace view public.creative_evaluation_summary
with (security_invoker = true)
as
select e.id as evaluation_id,
       e.variant_id,
       e.evaluator_type,
       e.created_at,
       count(s.criterion)::integer as criteria_count,
       round(avg(s.score), 2) as average_score
from public.creative_evaluations e
left join public.evaluation_scores s on s.evaluation_id = e.id
group by e.id;

comment on view public.creative_evaluation_summary is 'Середній бал за критеріями для кожної оцінки варіанта.';

revoke all on public.creative_evaluation_summary from anon;

-- ---------------------------------------------------------------------------
-- Доступ
-- ---------------------------------------------------------------------------

alter table public.campaigns enable row level security;
alter table public.audience_segments enable row level security;
alter table public.campaign_segments enable row level security;
alter table public.creative_briefs enable row level security;
alter table public.creative_variants enable row level security;
alter table public.creative_evaluations enable row level security;
alter table public.evaluation_scores enable row level security;

revoke all on public.campaigns, public.audience_segments, public.campaign_segments, public.creative_briefs,
  public.creative_variants, public.creative_evaluations, public.evaluation_scores from anon;

drop policy if exists campaigns_member_all on public.campaigns;
create policy campaigns_member_all on public.campaigns
for all to authenticated
using (public.can_access_workspace(workspace_id))
with check (public.can_access_workspace(workspace_id));

drop policy if exists audience_segments_member_all on public.audience_segments;
create policy audience_segments_member_all on public.audience_segments
for all to authenticated
using (public.can_access_workspace(workspace_id))
with check (public.can_access_workspace(workspace_id));

drop policy if exists campaign_segments_member_all on public.campaign_segments;
create policy campaign_segments_member_all on public.campaign_segments
for all to authenticated
using (public.can_access_workspace(workspace_id))
with check (public.can_access_workspace(workspace_id));

drop policy if exists creative_briefs_member_all on public.creative_briefs;
create policy creative_briefs_member_all on public.creative_briefs
for all to authenticated
using (public.can_access_campaign(campaign_id))
with check (public.can_access_campaign(campaign_id));

drop policy if exists creative_variants_member_all on public.creative_variants;
create policy creative_variants_member_all on public.creative_variants
for all to authenticated
using (public.can_access_campaign(campaign_id))
with check (public.can_access_campaign(campaign_id));

drop policy if exists creative_evaluations_member_read on public.creative_evaluations;
create policy creative_evaluations_member_read on public.creative_evaluations
for select to authenticated
using (public.can_access_variant(variant_id));

-- Учасник додає лише власну людську оцінку; оцінки LLM-судді пише шлюз.
drop policy if exists creative_evaluations_human_insert on public.creative_evaluations;
create policy creative_evaluations_human_insert on public.creative_evaluations
for insert to authenticated
with check (
  evaluator_type = 'human'
  and evaluator_user_id = auth.uid()
  and generation_job_id is null
  and public.can_access_variant(variant_id)
);

drop policy if exists creative_evaluations_own_delete on public.creative_evaluations;
create policy creative_evaluations_own_delete on public.creative_evaluations
for delete to authenticated
using (evaluator_type = 'human' and evaluator_user_id = auth.uid());

drop policy if exists evaluation_scores_member_read on public.evaluation_scores;
create policy evaluation_scores_member_read on public.evaluation_scores
for select to authenticated
using (public.can_access_evaluation(evaluation_id));

drop policy if exists evaluation_scores_own_insert on public.evaluation_scores;
create policy evaluation_scores_own_insert on public.evaluation_scores
for insert to authenticated
with check (
  exists (
    select 1
    from public.creative_evaluations e
    where e.id = evaluation_id
      and e.evaluator_type = 'human'
      and e.evaluator_user_id = auth.uid()
  )
);
