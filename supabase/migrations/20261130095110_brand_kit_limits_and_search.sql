-- Brand kit: ліміт брендів за тарифом, текстовий пошук по базі знань і зв'язок генерації з брендом.
--
-- 1. Кількість брендів простору обмежує тарифний план (plans.brand_limit).
-- 2. Якщо модель ембедингів недоступна, шлюз шукає фрагменти за словами (повнотекстовий пошук).
--    Це запасний шлях: пошук за змістом через вектори лишається основним.
-- 3. Документ пам'ятає, якою моделлю побудовані його вектори: вектори різних моделей непорівнянні.
-- 4. Завдання генерації посилається на бренд, контекст якого потрапив у промпт.

-- ---------------------------------------------------------------------------
-- Ліміт брендів
-- ---------------------------------------------------------------------------

-- Скільки брендів дозволяє простору його тариф. null — без обмеження.
-- Простір без активної підписки зберігає право на один бренд.
create or replace function public.workspace_brand_limit(p_workspace_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1
      from public.subscriptions s
      where s.workspace_id = p_workspace_id
        and s.status = 'active'
        and s.period_end > now()
    ) then (
      select p.brand_limit
      from public.subscriptions s
      join public.plans p on p.code = s.plan_code
      where s.workspace_id = p_workspace_id
        and s.status = 'active'
        and s.period_end > now()
      limit 1
    )
    else 1
  end
$$;

revoke execute on function public.workspace_brand_limit(uuid) from public, anon;
grant execute on function public.workspace_brand_limit(uuid) to authenticated, service_role;

create or replace function public.enforce_brand_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer;
  v_used integer;
begin
  -- блокування рядка простору не дає двом одночасним вставкам обійти ліміт
  perform 1 from public.workspaces w where w.id = new.workspace_id for update;

  v_limit := public.workspace_brand_limit(new.workspace_id);
  if v_limit is null then
    return new;
  end if;

  select count(*) into v_used from public.brands b where b.workspace_id = new.workspace_id;
  if v_used >= v_limit then
    raise exception 'brand_limit_reached' using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

revoke execute on function public.enforce_brand_limit() from public, anon, authenticated;

drop trigger if exists enforce_brand_limit on public.brands;
create trigger enforce_brand_limit
before insert on public.brands
for each row
execute function public.enforce_brand_limit();

-- ---------------------------------------------------------------------------
-- Модель ембедингів документа
-- ---------------------------------------------------------------------------

alter table public.brand_documents
  add column if not exists embedding_model text;

comment on column public.brand_documents.embedding_model is
  'Модель, якою побудовані вектори фрагментів. null — векторів немає, пошук іде лише за словами.';
comment on column public.brand_documents.status is
  'pending — ще не оброблено, indexed — фрагменти готові (з векторами, якщо задано embedding_model), failed — обробка не вдалася.';

-- ---------------------------------------------------------------------------
-- Текстовий пошук по фрагментах
-- ---------------------------------------------------------------------------

-- Конфігурація simple не залежить від мови: українських словників у PostgreSQL немає,
-- тому слова порівнюються без зведення до основи.
alter table public.brand_chunks
  add column if not exists content_tsv tsvector
  generated always as (to_tsvector('simple', content)) stored;

create index if not exists brand_chunks_content_tsv_idx
  on public.brand_chunks using gin (content_tsv);

-- Фрагменти бази знань бренду, що містять слова запиту. Достатньо збігу одного слова,
-- порядок визначає ts_rank_cd. Виконується з правами того, хто викликає.
create or replace function public.search_brand_chunks_text(
  p_brand_id uuid,
  p_query text,
  p_match_count integer default 5
)
returns table (
  chunk_id bigint,
  document_id uuid,
  content text,
  rank real
)
language sql
stable
security invoker
set search_path = public
as $$
  with words as (
    select lexeme
    from unnest(tsvector_to_array(to_tsvector('simple', left(coalesce(p_query, ''), 4000)))) as lexeme
    where char_length(lexeme) >= 3
    order by char_length(lexeme) desc, lexeme
    limit 40
  ),
  query as (
    -- кожне слово береться в лапки, тому спецсимволи запиту не ламають розбір
    select to_tsquery('simple', string_agg('''' || replace(lexeme, '''', '''''') || '''', ' | ')) as value
    from words
  )
  select c.id,
         c.document_id,
         c.content,
         ts_rank_cd(c.content_tsv, q.value) as rank
  from public.brand_chunks c
  cross join query q
  where q.value is not null
    and c.brand_id = p_brand_id
    and c.content_tsv @@ q.value
  order by rank desc, c.id
  limit least(greatest(coalesce(p_match_count, 5), 1), 20)
$$;

revoke execute on function public.search_brand_chunks_text(uuid, text, integer) from public, anon;
grant execute on function public.search_brand_chunks_text(uuid, text, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Бренд у завданні генерації
-- ---------------------------------------------------------------------------

alter table public.generation_jobs
  add column if not exists brand_id uuid;

alter table public.generation_jobs
  drop constraint if exists generation_jobs_brand_fkey;

-- складений ключ: бренд має належати тому самому простору, що й завдання
alter table public.generation_jobs
  add constraint generation_jobs_brand_fkey foreign key (brand_id, workspace_id)
    references public.brands (id, workspace_id) on delete set null (brand_id);

comment on column public.generation_jobs.brand_id is
  'Бренд, контекст якого (тон, знайдені фрагменти бази знань) додано в промпт.';

create index if not exists generation_jobs_brand_idx
  on public.generation_jobs (brand_id)
  where brand_id is not null;
