-- Каталог моделей для AI-шлюзу, доступ тарифних планів до них і перший шаблон промпту.
--
-- Ідентифікатори моделей звірені з документацією провайдерів 28.11.2026:
--   Google Gemini API — gemini-3.8-flash, gemini-3.5-flash-lite (є безкоштовний рівень);
--   Groq              — openai/gpt-oss-120b, openai/gpt-oss-20b (робочі моделі, не в списку знятих);
--   Anthropic         — claude-opus-5-5 (платна).
-- Добові ліміти нижче — це ліміти одного простору. Ліміти самих провайдерів спільні
-- для всього застосунку; коли провайдер відмовляє, шлюз бере наступну модель плану.

insert into public.ai_models (provider_code, code, name, modality, tier, credits_per_request, sort_order)
values
  ('google', 'gemini-3.8-flash', 'Gemini 3.8 Flash', 'text', 'free', 0, 10),
  ('google', 'gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite', 'text', 'free', 0, 20),
  ('groq', 'openai/gpt-oss-120b', 'GPT-OSS 120B (Groq)', 'text', 'free', 0, 30),
  ('groq', 'openai/gpt-oss-20b', 'GPT-OSS 20B (Groq)', 'text', 'free', 0, 40),
  ('anthropic', 'claude-opus-5-5', 'Claude Opus 5.5', 'text', 'paid', 10, 100)
on conflict (provider_code, code) do nothing;

-- Базові плани: тільки безкоштовні моделі з невеликим добовим лімітом.
-- Pro-плани: усі безкоштовні моделі з більшим лімітом і платна модель за кредити.
insert into public.plan_model_access (plan_code, model_id, daily_request_limit)
select access.plan_code, m.id, access.daily_request_limit
from (
  values
    ('solo_basic', 'google', 'gemini-3.5-flash-lite', 30),
    ('solo_basic', 'groq', 'openai/gpt-oss-20b', 30),
    ('team_basic', 'google', 'gemini-3.5-flash-lite', 100),
    ('team_basic', 'groq', 'openai/gpt-oss-20b', 100),
    ('solo_pro', 'google', 'gemini-3.8-flash', 200),
    ('solo_pro', 'google', 'gemini-3.5-flash-lite', 200),
    ('solo_pro', 'groq', 'openai/gpt-oss-120b', 200),
    ('solo_pro', 'groq', 'openai/gpt-oss-20b', 200),
    ('solo_pro', 'anthropic', 'claude-opus-5-5', null),
    ('team_pro', 'google', 'gemini-3.8-flash', 1000),
    ('team_pro', 'google', 'gemini-3.5-flash-lite', 1000),
    ('team_pro', 'groq', 'openai/gpt-oss-120b', 1000),
    ('team_pro', 'groq', 'openai/gpt-oss-20b', 1000),
    ('team_pro', 'anthropic', 'claude-opus-5-5', null)
) as access (plan_code, provider_code, model_code, daily_request_limit)
join public.ai_models m on m.provider_code = access.provider_code and m.code = access.model_code
on conflict (plan_code, model_id) do nothing;

-- Шаблон «тексти для банера», версія 1.
insert into public.prompt_templates (code, version, purpose, system_prompt, user_prompt, output_schema, is_active)
select
  'ad_copy',
  1,
  'copy',
  $prompt$You write short advertising copy for display banners. A banner has very little space, so every character matters: the headline has to be understood at a glance, and the supporting line only adds what the headline could not say.

Write in the language named in the brief. Stay with the facts given in the brief: do not invent prices, discounts, dates, awards or guarantees. Avoid claims that ad platforms reject, such as "the best", "number one" or guaranteed results, unless the brief states them as facts.

Make the variants differ from each other in angle (for example a benefit, urgency, curiosity, a familiar situation), not only in wording.

Reply with JSON only, in this shape:
{"variants": [{"headline": "...", "body": "...", "cta": "...", "angle": "..."}]}

headline: up to 40 characters.
body: up to 90 characters.
cta: up to 20 characters, a verb phrase.
angle: one or two words naming the idea behind the variant.$prompt$,
  $prompt$Brief for the banner copy.

Product: {{product_name}}
What it is: {{product_description}}
Audience: {{audience}}
Key message: {{key_message}}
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
  select 1 from public.prompt_templates where code = 'ad_copy' and version = 1
);
