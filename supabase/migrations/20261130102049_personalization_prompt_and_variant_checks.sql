-- Персоналізація рекламного тексту під сегмент аудиторії.
--
-- 1. Шаблон промпту ad_copy_personalized: той самий продукт і та сама пропозиція,
--    але акценти й формулювання підбираються під профіль сегмента.
-- 2. Перевірка варіанта креативу: сегмент, бриф, документ редактора, батьківський варіант
--    і завдання генерації мають належати тій самій кампанії чи тому самому простору.
--    Варіанти записує клієнт, тому узгодженість посилань гарантує база.
--    Під час оновлення перевіряються лише змінені посилання: каскадне видалення простору
--    обнуляє їх по одному, і решта в цей момент може вказувати на вже видалені рядки.

-- ---------------------------------------------------------------------------
-- Шаблон «персоналізований текст для банера», версія 1
-- ---------------------------------------------------------------------------

insert into public.prompt_templates (code, version, purpose, system_prompt, user_prompt, output_schema, is_active)
select
  'ad_copy_personalized',
  1,
  'personalization',
  $prompt$You write short advertising copy for display banners and adapt it to one audience segment. The same product is advertised to several segments, and each of them should feel that the copy was written for them.

Use the segment profile to decide what to emphasise: the benefit that matters to these people, a situation they recognise, the words they would use themselves. The facts stay the same for every segment: the offer, prices, dates and conditions come only from the brief.

Speak to an interest or a situation, not to a personal trait. Never state or imply that you know the reader's age, health, income, origin, religion or other personal characteristics. Write "For long days on campus", not "Are you a 20-year-old student?". Ad platforms reject copy that asserts personal attributes.

Write in the language named in the brief. Do not invent prices, discounts, dates, awards or guarantees. Avoid claims such as "the best" or "number one" unless the brief states them as facts. Follow the restrictions of the brief without exception, and include what the brief says must be mentioned.

Make the variants differ from each other in angle, not only in wording.

Reply with JSON only, in this shape:
{"variants": [{"headline": "...", "body": "...", "cta": "...", "angle": "..."}]}

headline: up to 40 characters.
body: up to 90 characters.
cta: up to 20 characters, a verb phrase.
angle: one or two words naming the idea that ties the variant to this segment.$prompt$,
  $prompt$Brief for personalised banner copy.

Product: {{product_name}}
What it is: {{product_description}}
Campaign objective: {{objective}}
Key message: {{key_message}}
Preferred call to action: {{call_to_action}}
Must be mentioned: {{mandatory_elements}}
Restrictions: {{restrictions}}

Audience segment: {{segment_name}}
Segment profile:
{{segment_profile}}

Tone of voice: {{tone}}
Language of the copy: {{language}}
Number of variants: {{variants_count}}$prompt$,
  '{
    "type": "object",
    "required": ["variants"],
    "properties": {
      "variants": {
        "type": "array",
        "minItems": 1,
        "maxItems": 10,
        "items": {
          "type": "object",
          "required": ["headline", "body", "cta"],
          "properties": {
            "headline": {"type": "string", "maxLength": 60},
            "body": {"type": "string", "maxLength": 140},
            "cta": {"type": "string", "maxLength": 30},
            "angle": {"type": "string", "maxLength": 40}
          }
        }
      }
    }
  }'::jsonb,
  true
where not exists (
  select 1 from public.prompt_templates where code = 'ad_copy_personalized' and version = 1
);

-- ---------------------------------------------------------------------------
-- Узгодженість посилань варіанта креативу
-- ---------------------------------------------------------------------------

create or replace function public.validate_creative_variant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_workspace_id uuid;
  v_check_all boolean := tg_op = 'INSERT' or new.campaign_id is distinct from old.campaign_id;
begin
  select c.workspace_id into v_workspace_id
  from public.campaigns c
  where c.id = new.campaign_id;

  -- кампанії вже немає (каскадне видалення) або ще немає (це відхилить зовнішній ключ)
  if v_workspace_id is null then
    return new;
  end if;

  if new.segment_id is not null and (v_check_all or new.segment_id is distinct from old.segment_id) and not exists (
    select 1 from public.audience_segments s
    where s.id = new.segment_id and s.workspace_id = v_workspace_id
  ) then
    raise exception 'variant_segment_outside_workspace' using errcode = 'check_violation';
  end if;

  if new.brief_id is not null and (v_check_all or new.brief_id is distinct from old.brief_id) and not exists (
    select 1 from public.creative_briefs b
    where b.id = new.brief_id and b.campaign_id = new.campaign_id
  ) then
    raise exception 'variant_brief_of_another_campaign' using errcode = 'check_violation';
  end if;

  if new.project_id is not null and (v_check_all or new.project_id is distinct from old.project_id) and not exists (
    select 1 from public.projects p
    where p.id = new.project_id and p.workspace_id = v_workspace_id
  ) then
    raise exception 'variant_project_outside_workspace' using errcode = 'check_violation';
  end if;

  if new.parent_variant_id is not null and (v_check_all or new.parent_variant_id is distinct from old.parent_variant_id) and not exists (
    select 1 from public.creative_variants v
    where v.id = new.parent_variant_id and v.campaign_id = new.campaign_id
  ) then
    raise exception 'variant_parent_of_another_campaign' using errcode = 'check_violation';
  end if;

  if new.generation_job_id is not null and (v_check_all or new.generation_job_id is distinct from old.generation_job_id) and not exists (
    select 1 from public.generation_jobs j
    where j.id = new.generation_job_id and j.workspace_id = v_workspace_id
  ) then
    raise exception 'variant_job_outside_workspace' using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

revoke execute on function public.validate_creative_variant() from public, anon, authenticated;

drop trigger if exists validate_creative_variant on public.creative_variants;
create trigger validate_creative_variant
before insert or update of campaign_id, brief_id, segment_id, project_id, parent_variant_id, generation_job_id
on public.creative_variants
for each row
execute function public.validate_creative_variant();
