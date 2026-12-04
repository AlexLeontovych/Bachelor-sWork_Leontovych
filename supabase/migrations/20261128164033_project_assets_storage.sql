-- Аудит 28.11.2026: M-12 (розмір відповідей), нормалізація зберігання зображень.
--
-- Було: зображення шарів лежали в jsonb-полі projects.images як base64, причому
-- двічі (у полях url і base64). Один шар важив сотні кілобайт, список проєктів —
-- мегабайти, а той самий файл дублювався в кожному клоні проєкту.
--
-- Стало: файли лежать у Storage (приватний бакет project-assets), а в шарі
-- зберігається лише шлях assetPath. Таблиця public.assets — реєстр файлів простору:
-- вона дає дедуплікацію за хешем вмісту і метадані без звернення до Storage.
--
-- Шлях об'єкта: <workspace_id>/<sha256>.<розширення>. Вміст незмінний, тому
-- політик на оновлення й видалення немає: ці дії доступні лише service_role.

begin;

-- 1. Реєстр файлів простору.
create table if not exists public.assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  storage_path text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime_type text not null check (mime_type like 'image/%'),
  size_bytes integer not null check (size_bytes > 0),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint assets_storage_path_key unique (storage_path),
  -- Один і той самий файл у межах простору зберігається один раз.
  constraint assets_workspace_sha256_key unique (workspace_id, sha256),
  -- Шлях завжди відповідає простору та хешу, тож запис не може вказувати на чужий файл.
  constraint assets_storage_path_matches check (
    storage_path like workspace_id::text || '/' || sha256 || '.%'
  )
);

comment on table public.assets is 'Файли зображень простору в Storage (бакет project-assets). Шари проєктів посилаються на них через assetPath.';

alter table public.assets enable row level security;

revoke all on table public.assets from anon, authenticated;
grant select, insert on table public.assets to authenticated;

drop policy if exists "assets_member_read" on public.assets;
create policy "assets_member_read"
on public.assets
for select
to authenticated
using (public.is_workspace_member(workspace_id));

drop policy if exists "assets_member_insert" on public.assets;
create policy "assets_member_insert"
on public.assets
for insert
to authenticated
with check (
  public.is_workspace_member(workspace_id)
  and created_by = auth.uid()
);

-- 2. Приватний бакет: лише зображення, до 10 МБ на файл.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'project-assets',
  'project-assets',
  false,
  10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']
)
on conflict (id) do nothing;

-- 3. Простір визначається першим сегментом шляху. Некоректний шлях дає null,
--    і політики нижче відмовляють у доступі замість помилки приведення типу.
create or replace function public.storage_object_workspace_id(object_name text)
returns uuid
language plpgsql
immutable
set search_path = public
as $$
begin
  return split_part(object_name, '/', 1)::uuid;
exception
  when others then
    return null;
end;
$$;

-- 4. Доступ до файлів мають лише учасники відповідного простору.
drop policy if exists "project_assets_member_read" on storage.objects;
create policy "project_assets_member_read"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'project-assets'
  and public.is_workspace_member(public.storage_object_workspace_id(name))
);

drop policy if exists "project_assets_member_upload" on storage.objects;
create policy "project_assets_member_upload"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'project-assets'
  and public.is_workspace_member(public.storage_object_workspace_id(name))
);

notify pgrst, 'reload schema';

commit;
