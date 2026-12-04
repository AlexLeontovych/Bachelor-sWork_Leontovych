-- Друга стокова бібліотека і кеш пошуку фото.
--
-- 1. Pixabay серед дозволених джерел стокових фото в assets.
-- 2. stock_search_cache — збережені результати пошуку фото. Умови Pixabay вимагають кешувати
--    запити на добу; до того ж ліміт запитів до бібліотеки спільний для всього застосунку,
--    тож однаковий запит двох користувачів не повинен іти в бібліотеку двічі.

-- ---------------------------------------------------------------------------
-- Pixabay як джерело стокових фото
-- ---------------------------------------------------------------------------

alter table public.assets
  drop constraint if exists assets_source_provider_check;

alter table public.assets
  add constraint assets_source_provider_check check (source_provider is null or source_provider in ('pexels', 'pixabay'));

-- ---------------------------------------------------------------------------
-- Кеш пошуку стокових фото
-- ---------------------------------------------------------------------------

create table if not exists public.stock_search_cache (
  provider text not null,
  query text not null,
  orientation text not null,
  page smallint not null,
  per_page smallint not null,
  photos jsonb not null,
  fetched_at timestamptz not null default now(),
  -- Ключ кешу — усе, від чого залежить відповідь бібліотеки.
  constraint stock_search_cache_pkey primary key (provider, query, orientation, page, per_page),
  constraint stock_search_cache_provider_check check (provider in ('pexels', 'pixabay')),
  -- Запит зберігається зведеним до одного вигляду, інакше «Coffee cup» і «coffee  cup» були б різними рядками.
  constraint stock_search_cache_query_normalized check (
    query = lower(btrim(query)) and query !~ '\s{2,}' and char_length(query) between 1 and 80
  ),
  constraint stock_search_cache_orientation_check check (orientation in ('landscape', 'portrait', 'square')),
  constraint stock_search_cache_page_check check (page between 1 and 5),
  constraint stock_search_cache_per_page_check check (per_page between 1 and 8),
  constraint stock_search_cache_photos_is_array check (jsonb_typeof(photos) = 'array')
);

comment on table public.stock_search_cache is 'Збережені результати пошуку стокових фото; рядок живе до доби, застарілі прибирає функція stock-photos.';
comment on column public.stock_search_cache.photos is 'Кандидати у вигляді, який функція віддає застосунку. Свідома денормалізація: кеш читається цілим і ніколи не оновлюється частинами.';

-- Прибирання застарілих рядків: delete ... where fetched_at < межа.
create index if not exists stock_search_cache_fetched_at_idx on public.stock_search_cache (fetched_at);

-- Кеш читає і пише лише функція stock-photos (роль service_role). Політик немає навмисно:
-- з увімкненим RLS це означає «нікому, крім service_role».
alter table public.stock_search_cache enable row level security;

revoke all on table public.stock_search_cache from anon, authenticated;
grant select, insert, update, delete on table public.stock_search_cache to service_role;
