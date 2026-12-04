-- Аудит 28.11.2026: H-3, M-4, M-5, M-7, M-8.
--
-- Оновлення тригера workflow проєктів. Тіло функції взято з міграції
-- 20260416_paid_workspace_onboarding.sql (воно збігається з розгорнутою базою),
-- змінені місця позначені коментарями з ідентифікаторами знахідок аудиту:
--   H-3  учасник із workflow_role = 'lead' отримує права ліда;
--   M-4  членство виконавця перевіряється лише при призначенні;
--   M-5  розробник не може при створенні призначити іншого виконавця чи QA;
--   M-7  записи без користувача дозволені довіреним джерелам (service_role,
--        панель, каскади зовнішніх ключів), анонім через API відхиляється;
--   M-8  is_public_preview змінює лише лід.

begin;

create or replace function public.validate_project_workflow()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_id uuid := auth.uid();
  actor_access_role text;
  actor_workspace_id uuid;
  actor_workspace_role text;
  actor_team_role text;
  actor_is_workspace_owner boolean;
  actor_workspace_type text;
  request_role text;
begin
  if actor_id is null then
    -- M-7. Запит без користувача — це або анонім через API, або довірене джерело:
    -- service_role (edge-функції), панель Supabase, каскадні дії зовнішніх ключів.
    -- API завжди підключається як authenticator, тому довіряємо лише service_role
    -- та підключенням, що йдуть не через API.
    request_role := coalesce(
      nullif(current_setting('request.jwt.claim.role', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
    );

    if request_role = 'service_role' or session_user <> 'authenticator' then
      return case when tg_op = 'DELETE' then old else new end;
    end if;

    raise exception 'Authentication is required to manage projects.';
  end if;

  actor_workspace_id := case
    when tg_op = 'INSERT' then new.workspace_id
    when tg_op = 'UPDATE' then coalesce(new.workspace_id, old.workspace_id)
    else old.workspace_id
  end;

  if actor_workspace_id is null then
    raise exception 'Each project must belong to a workspace.';
  end if;

  -- Порожня роль у профілі не повинна обходити перевірки нижче (null <> 'admin' дає null).
  actor_access_role := coalesce(public.current_access_role(), 'user');
  actor_workspace_role := public.current_workspace_membership_role(actor_workspace_id, actor_id);
  actor_is_workspace_owner := public.is_workspace_owner(actor_workspace_id, actor_id);
  actor_team_role := coalesce(public.current_workspace_team_role(actor_workspace_id, actor_id), 'developer');
  actor_workspace_type := coalesce(public.current_workspace_type(actor_workspace_id), 'team');

  if actor_workspace_role is null and actor_access_role <> 'admin' then
    raise exception 'Only workspace members can manage projects.';
  end if;

  if tg_op <> 'DELETE' then
    if tg_op = 'UPDATE'
       and old.workspace_id is not null
       and new.workspace_id is distinct from old.workspace_id
       and actor_access_role <> 'admin' then
      raise exception 'Changing the project workspace is not supported.';
    end if;

    -- M-4. Членство виконавця перевіряється лише при призначенні. Інакше після
    -- видалення учасника його проєкти неможливо було змінити взагалі.
    if new.developer_id is not null
       and (tg_op = 'INSERT' or new.developer_id is distinct from old.developer_id)
       and not public.is_workspace_member(actor_workspace_id, new.developer_id) then
      raise exception 'The assigned developer must belong to the selected workspace.';
    end if;

    if new.qa_id is not null
       and (tg_op = 'INSERT' or new.qa_id is distinct from old.qa_id)
       and not public.is_workspace_member(actor_workspace_id, new.qa_id) then
      raise exception 'The assigned QA must belong to the selected workspace.';
    end if;
  end if;

  -- H-3. Учасник із роллю lead керує проєктами нарівні з власником простору.
  if actor_access_role = 'admin' or actor_is_workspace_owner or actor_team_role = 'lead' then
    if tg_op = 'INSERT' then
      new.workspace_id := actor_workspace_id;
      new.user_id := coalesce(new.user_id, actor_id);
      new.developer_id := coalesce(new.developer_id, actor_id);
      new.status := coalesce(new.status, 'development');
      new.is_archived := coalesce(new.is_archived, false);

      if actor_workspace_type = 'personal' and new.qa_id is null then
        new.qa_id := actor_id;
      end if;
    elsif tg_op = 'UPDATE' then
      new.workspace_id := old.workspace_id;

      if actor_workspace_type = 'personal' and new.qa_id is null then
        new.qa_id := actor_id;
      end if;

      if new.status = 'qa' and new.qa_id is null then
        raise exception 'Assign a QA before moving the project to QA.';
      end if;

      if coalesce(new.is_archived, false) and old.status <> 'production' then
        raise exception 'Only production projects can be archived.';
      end if;

      if coalesce(new.is_archived, false) and new.archived_at is null then
        new.archived_at := now();
      end if;

      if coalesce(new.is_archived, false) and new.archived_by is null then
        new.archived_by := actor_id;
      end if;

      if not coalesce(new.is_archived, false) then
        new.archived_at := null;
        new.archived_by := null;
      end if;
    end if;

    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    if actor_team_role <> 'developer' then
      raise exception 'Only workspace owners and developers can create projects.';
    end if;

    new.workspace_id := actor_workspace_id;
    new.user_id := actor_id;
    -- M-5. Розробник створює проєкт лише на себе; QA призначає лід.
    new.developer_id := actor_id;
    new.qa_id := null;
    new.status := 'development';
    new.is_archived := false;
    new.qa_feedback_note := null;
    -- M-8. Публікувати проєкт для гостей може лише лід.
    new.is_public_preview := false;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    new.workspace_id := old.workspace_id;

    if new.is_archived is distinct from old.is_archived
      or new.archived_at is distinct from old.archived_at
      or new.archived_by is distinct from old.archived_by then
      raise exception 'Only workspace owners can archive projects.';
    end if;

    if new.is_public_preview is distinct from old.is_public_preview then
      raise exception 'Only workspace leads can change public preview access.';
    end if;

    if old.status = 'development' then
      if old.developer_id is distinct from actor_id then
        raise exception 'Only the assigned developer or workspace owner can update this project in Development.';
      end if;

      if actor_team_role <> 'developer' then
        raise exception 'Only developers can update projects in Development.';
      end if;

      if new.status not in ('development', 'qa') then
        raise exception 'Developers can only move projects from Development to QA.';
      end if;

      if new.status = 'qa' and new.qa_id is null then
        raise exception 'Assign a QA before sending the project to QA.';
      end if;
    elsif old.status = 'qa' then
      if old.qa_id is distinct from actor_id then
        raise exception 'Only the assigned QA or workspace owner can update this project in QA.';
      end if;

      if actor_team_role <> 'qa' then
        raise exception 'Only QA can update projects in QA.';
      end if;

      if new.status not in ('development', 'qa', 'production') then
        raise exception 'QA can only move projects to Development or Production.';
      end if;

      if new.status = 'development' and coalesce(trim(new.qa_feedback_note), '') = '' then
        raise exception 'Feedback is required when returning a project to Development.';
      end if;
    elsif old.status = 'production' then
      raise exception 'Only workspace owners can update projects in Production.';
    end if;

    if new.user_id is distinct from old.user_id then
      raise exception 'Only workspace owners can change the project creator.';
    end if;

    if new.developer_id is distinct from old.developer_id then
      raise exception 'Only workspace owners can change the assigned developer.';
    end if;

    if new.qa_id is distinct from old.qa_id then
      raise exception 'Only workspace owners can change the assigned QA.';
    end if;

    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.status = 'development' then
      if old.developer_id is distinct from actor_id or actor_team_role <> 'developer' then
        raise exception 'Only the assigned developer or workspace owner can delete this project in Development.';
      end if;
    elsif old.status = 'qa' then
      if old.qa_id is distinct from actor_id or actor_team_role <> 'qa' then
        raise exception 'Only the assigned QA or workspace owner can delete this project in QA.';
      end if;
    else
      raise exception 'Only workspace owners can delete projects in Production.';
    end if;

    return old;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

notify pgrst, 'reload schema';

commit;
