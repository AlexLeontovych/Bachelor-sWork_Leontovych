-- Бренди простору (brand kit) і база знань бренду для пошуку за змістом (RAG).
--
-- Документи бренду діляться на фрагменти, для кожного зберігається вектор (pgvector).
-- Перед генерацією шлюз знаходить найближчі до запиту фрагменти і додає їх у промпт.

create extension if not exists vector with schema extensions;

create table if not exists public.brands (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  tagline text,
  description text,
  tone_of_voice text,
  website_url text,
  logo_asset_id uuid references public.assets(id) on delete set null,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint brands_name_not_blank check (char_length(btrim(name)) between 1 and 120),
  -- потрібне для складених зовнішніх ключів: дочірній рядок має бути з того самого простору
  constraint brands_id_workspace_key unique (id, workspace_id)
);

comment on table public.brands is 'Бренд простору: назва, опис, тон комунікації, логотип.';

create unique index if not exists brands_workspace_name_key
  on public.brands (workspace_id, lower(btrim(name)));

drop trigger if exists set_brands_updated_at on public.brands;
create trigger set_brands_updated_at
before update on public.brands
for each row
execute function public.set_row_updated_at();

create table if not exists public.brand_colors (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete cascade,
  role text not null,
  hex text not null,
  created_at timestamptz not null default now(),
  constraint brand_colors_brand_role_key unique (brand_id, role),
  constraint brand_colors_role_check check (role in ('primary', 'secondary', 'accent', 'background', 'text')),
  constraint brand_colors_hex_check check (hex ~ '^#[0-9a-f]{6}$')
);

comment on table public.brand_colors is 'Палітра бренду: один колір на роль.';

create table if not exists public.brand_fonts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete cascade,
  role text not null,
  family text not null,
  weight smallint not null default 400,
  created_at timestamptz not null default now(),
  constraint brand_fonts_brand_role_key unique (brand_id, role),
  constraint brand_fonts_role_check check (role in ('heading', 'body')),
  constraint brand_fonts_family_not_blank check (char_length(btrim(family)) between 1 and 80),
  constraint brand_fonts_weight_check check (weight between 100 and 900 and weight % 100 = 0)
);

comment on table public.brand_fonts is 'Шрифти бренду: заголовковий та основний.';

create table if not exists public.brand_documents (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete cascade,
  title text not null,
  source_type text not null default 'text',
  source_url text,
  content text not null,
  status text not null default 'pending',
  error_message text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint brand_documents_title_not_blank check (char_length(btrim(title)) between 1 and 200),
  constraint brand_documents_source_type_check check (source_type in ('text', 'url', 'file')),
  constraint brand_documents_source_url_check check ((source_type = 'url') = (source_url is not null)),
  constraint brand_documents_status_check check (status in ('pending', 'indexed', 'failed')),
  constraint brand_documents_content_size check (char_length(content) between 1 and 200000),
  constraint brand_documents_id_brand_key unique (id, brand_id)
);

comment on table public.brand_documents is 'Матеріали бренду (гайдлайни, описи продуктів), з яких будується база знань.';
comment on column public.brand_documents.status is 'pending — ще не проіндексовано, indexed — фрагменти з векторами готові, failed — індексація не вдалася.';

create index if not exists brand_documents_brand_idx on public.brand_documents (brand_id, created_at desc);

drop trigger if exists set_brand_documents_updated_at on public.brand_documents;
create trigger set_brand_documents_updated_at
before update on public.brand_documents
for each row
execute function public.set_row_updated_at();

create table if not exists public.brand_chunks (
  id bigint generated always as identity primary key,
  document_id uuid not null,
  -- brand_id повторює бренд документа, щоб пошук фільтрував фрагменти без з'єднання;
  -- складений зовнішній ключ не дає значенням розійтися
  brand_id uuid not null,
  chunk_index integer not null,
  content text not null,
  token_count integer,
  embedding extensions.vector(768),
  created_at timestamptz not null default now(),
  constraint brand_chunks_document_fkey foreign key (document_id, brand_id)
    references public.brand_documents (id, brand_id) on delete cascade,
  constraint brand_chunks_document_index_key unique (document_id, chunk_index),
  constraint brand_chunks_index_check check (chunk_index >= 0),
  constraint brand_chunks_token_count_check check (token_count is null or token_count > 0),
  constraint brand_chunks_content_not_blank check (char_length(content) > 0)
);

comment on table public.brand_chunks is 'Фрагменти документів бренду з векторами для пошуку за змістом.';
comment on column public.brand_chunks.embedding is 'Вектор фрагмента, 768 вимірів (розмірність обраної моделі ембедингів).';

create index if not exists brand_chunks_brand_idx on public.brand_chunks (brand_id);

create index if not exists brand_chunks_embedding_idx
  on public.brand_chunks using hnsw (embedding extensions.vector_cosine_ops);

-- Чи має поточний користувач доступ до бренду (через членство у просторі бренду).
create or replace function public.can_access_brand(p_brand_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.brands b
    where b.id = p_brand_id
      and public.can_access_workspace(b.workspace_id)
  )
$$;

revoke execute on function public.can_access_brand(uuid) from public, anon;
grant execute on function public.can_access_brand(uuid) to authenticated, service_role;

-- Найближчі до запиту фрагменти бази знань бренду (косинусна подібність).
-- Виконується з правами того, хто викликає, тому політики доступу діють і тут.
create or replace function public.match_brand_chunks(
  p_brand_id uuid,
  p_query_embedding extensions.vector(768),
  p_match_count integer default 5,
  p_min_similarity double precision default 0
)
returns table (
  chunk_id bigint,
  document_id uuid,
  content text,
  similarity double precision
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select c.id,
         c.document_id,
         c.content,
         1 - (c.embedding <=> p_query_embedding) as similarity
  from public.brand_chunks c
  where c.brand_id = p_brand_id
    and c.embedding is not null
    and 1 - (c.embedding <=> p_query_embedding) >= p_min_similarity
  order by c.embedding <=> p_query_embedding
  limit least(greatest(coalesce(p_match_count, 5), 1), 20)
$$;

revoke execute on function public.match_brand_chunks(uuid, extensions.vector, integer, double precision) from public, anon;
grant execute on function public.match_brand_chunks(uuid, extensions.vector, integer, double precision) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Доступ: учасники простору керують брендами свого простору.
-- Фрагменти з векторами створює тільки шлюз, клієнт їх лише читає.
-- ---------------------------------------------------------------------------

alter table public.brands enable row level security;
alter table public.brand_colors enable row level security;
alter table public.brand_fonts enable row level security;
alter table public.brand_documents enable row level security;
alter table public.brand_chunks enable row level security;

revoke all on public.brands, public.brand_colors, public.brand_fonts, public.brand_documents, public.brand_chunks from anon;
revoke insert, update, delete, truncate on public.brand_chunks from authenticated;

drop policy if exists brands_member_read on public.brands;
create policy brands_member_read on public.brands
for select to authenticated
using (public.can_access_workspace(workspace_id));

drop policy if exists brands_member_insert on public.brands;
create policy brands_member_insert on public.brands
for insert to authenticated
with check (public.can_access_workspace(workspace_id));

drop policy if exists brands_member_update on public.brands;
create policy brands_member_update on public.brands
for update to authenticated
using (public.can_access_workspace(workspace_id))
with check (public.can_access_workspace(workspace_id));

drop policy if exists brands_member_delete on public.brands;
create policy brands_member_delete on public.brands
for delete to authenticated
using (public.can_access_workspace(workspace_id));

drop policy if exists brand_colors_member_all on public.brand_colors;
create policy brand_colors_member_all on public.brand_colors
for all to authenticated
using (public.can_access_brand(brand_id))
with check (public.can_access_brand(brand_id));

drop policy if exists brand_fonts_member_all on public.brand_fonts;
create policy brand_fonts_member_all on public.brand_fonts
for all to authenticated
using (public.can_access_brand(brand_id))
with check (public.can_access_brand(brand_id));

drop policy if exists brand_documents_member_all on public.brand_documents;
create policy brand_documents_member_all on public.brand_documents
for all to authenticated
using (public.can_access_brand(brand_id))
with check (public.can_access_brand(brand_id));

drop policy if exists brand_chunks_member_read on public.brand_chunks;
create policy brand_chunks_member_read on public.brand_chunks
for select to authenticated
using (public.can_access_brand(brand_id));
