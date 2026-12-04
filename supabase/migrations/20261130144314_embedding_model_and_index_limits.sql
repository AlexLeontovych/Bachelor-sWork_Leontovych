-- Модель ембедингів у каталозі та добові ліміти індексації документів бренду.
--
-- Досі індексація (функція brand-ingest) не залишала сліду в базі й нічим не обмежувалася:
-- учасник простору міг запускати її в циклі та вичерпати спільний для застосунку ключ моделі
-- ембедингів. Тепер модель ембедингів — звичайний рядок каталогу, тому для неї діє той самий
-- механізм, що й для текстових моделей: plan_model_access задає добовий ліміт за планом,
-- а кожен запуск індексації записується в generation_jobs із видом embedding.

insert into public.ai_models (provider_code, code, name, modality, tier, credits_per_request, embedding_dimensions, sort_order)
values ('google', 'gemini-embedding-2', 'Gemini Embedding 2', 'embedding', 'free', 0, 768, 200)
on conflict (provider_code, code) do nothing;

-- Скільки разів на добу простір може індексувати документи бренду.
insert into public.plan_model_access (plan_code, model_id, daily_request_limit)
select access.plan_code, m.id, access.daily_request_limit
from (
  values
    ('solo_basic', 20),
    ('team_basic', 40),
    ('solo_pro', 100),
    ('team_pro', 200)
) as access (plan_code, daily_request_limit)
join public.ai_models m on m.provider_code = 'google' and m.code = 'gemini-embedding-2'
on conflict (plan_code, model_id) do nothing;
