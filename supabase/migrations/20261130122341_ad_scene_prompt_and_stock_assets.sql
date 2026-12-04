-- Реклама за описом: сцена цілком (композиція, тексти, фото, анімація) з одного запиту.
--
-- 1. Шаблон промпту ad_scene: модель повертає план сцени у вигляді JSON, а застосунок
--    перевіряє його, знаходить фото і збирає звичайні шари редактора та кроки анімації.
-- 2. Походження зображень: до завантажених і згенерованих додаються стокові фото.
--    Для стокового фото зберігається, звідки воно і хто автор, — це потрібно, щоб
--    вказати автора і щоб можна було перевірити ліцензію кожного файлу простору.

-- ---------------------------------------------------------------------------
-- Шаблон «сцена реклами за описом», версія 1
-- ---------------------------------------------------------------------------

insert into public.prompt_templates (code, version, purpose, system_prompt, user_prompt, output_schema, is_active)
select
  'ad_scene',
  1,
  'layout',
  $prompt$You are an art director who designs animated display ads. You get a description of what the client wants to see and you return a complete scene: the layout, the copy, the photos to look for and the animation.

A program builds the ad from your answer, so the answer is a JSON scene plan and nothing else. The program knows three kinds of elements:
- "image" is a stock photo. You never see the photo. You write a search query for a stock photo library, and the program crops the photo it finds to the box you give.
- "shape" is a rectangle filled with one colour, with optional rounded corners and transparency. Use shapes for colour blocks, panels behind text and buttons.
- "text" is a block of text that wraps inside its width.

Geometry. Coordinates are pixels from the top-left corner of the canvas, and the canvas size is given in the request. Every element lies fully inside the canvas. Elements are drawn in the order you list them: the first is at the back, the last is on top. Keep text at least 32 px away from the canvas edges, or 24 px when the canvas is narrower than 500 px.

Readability. Because you cannot see the photo, text must never sit directly on it. Put text on the background colour or on a shape. To place text over a photo, first put a shape between them with an opacity of at least 0.6. Choose a text colour that contrasts strongly with what is behind it.

Text size. A text block is about (number of lines × font_size × 1.2) px tall, and one line holds about width / (font_size × 0.6) characters, or width / (font_size × 0.68) when the text is bold. Use this to leave enough room: text blocks must not overlap each other. A button is a shape with a text on top of it: give the text the same x and width as the shape, align it to the centre, and set its y to shape y + (shape height − font_size × 1.2) / 2.

Composition. Pick one clear idea: for example a photo on one side and the copy on the other, or a photo across the canvas with a panel for the copy. Use one headline, at most one supporting line and one call to action. Use one photo unless the description clearly asks for more, and never more than three. Use a small palette: a background, one accent colour and the text colours. When a brand style is given, take the colours and fonts from it.

Photo queries. Write each query in English, two to five words, naming concrete visible things: the subject and the setting. Stock libraries match keywords, so abstract ideas, brand names and words like "advertisement" or "banner" return poor results.

Copy. Write in the language named in the request. State only facts from the description: do not invent prices, discounts, dates, awards or guarantees. Avoid claims such as "the best" unless the description states them. Do not state or imply that you know personal characteristics of the reader. Headline up to 40 characters, supporting line up to 90, call to action up to 20.

Animation. List the steps in the order they play. A step brings one element in with a preset: "fade", "float" (rises into place), "slide" (comes from the left), "zoom", "spin", "bounce", "pop" or "wipe". Two more presets, "heartbeat" (a pulse) and "jiggle" (a short shake), draw attention to an element that is visible from the start. Give each element at most one step; an element without a step is simply visible from the start. "start" is "after" (when the previous step has finished) or "with" (together with the previous step). Bring in the backdrop first, then the headline, then the supporting line, and the call to action last. A button shape and its text enter together. Each step lasts 0.3 to 1.5 seconds, and the whole animation stays under 6 seconds.

Reply with JSON only, in this shape:
{"background": "#rrggbb", "elements": [{"id": "photo", "type": "image", "query": "...", "x": 0, "y": 0, "width": 0, "height": 0}, {"id": "panel", "type": "shape", "color": "#rrggbb", "opacity": 1, "radius": 0, "x": 0, "y": 0, "width": 0, "height": 0}, {"id": "headline", "type": "text", "text": "...", "font_size": 40, "bold": true, "color": "#rrggbb", "align": "left", "font": "Arial", "x": 0, "y": 0, "width": 0}], "animation": [{"element": "photo", "preset": "fade", "start": "after", "duration": 0.8, "pause": 0.2}]}

id: a short lowercase name, unique in the scene, for example "photo", "headline", "cta-button", "cta-text".
align: "left", "center" or "right".
font: one of Arial, Helvetica, Verdana, Tahoma, Trebuchet MS, Georgia, Times New Roman, Courier New.
pause: seconds to wait after the step, 0 to 2.$prompt$,
  $prompt$Design an animated ad.

What the client wants to see: {{description}}

Canvas: {{canvas_width}} × {{canvas_height}} px ({{orientation}})
Language of the copy: {{language}}
Brand style: {{brand_style}}$prompt$,
  '{
    "type": "object",
    "required": ["background", "elements", "animation"],
    "properties": {
      "background": {"type": "string", "maxLength": 9},
      "elements": {
        "type": "array",
        "minItems": 2,
        "maxItems": 16,
        "items": {
          "type": "object",
          "required": ["id", "type", "x", "y", "width"],
          "properties": {
            "id": {"type": "string", "maxLength": 40},
            "type": {"type": "string", "maxLength": 10},
            "query": {"type": "string", "maxLength": 120},
            "text": {"type": "string", "maxLength": 300},
            "color": {"type": "string", "maxLength": 9},
            "align": {"type": "string", "maxLength": 10},
            "font": {"type": "string", "maxLength": 40},
            "x": {"type": "number"},
            "y": {"type": "number"},
            "width": {"type": "number"},
            "height": {"type": "number"},
            "font_size": {"type": "number"},
            "opacity": {"type": "number"},
            "radius": {"type": "number"}
          }
        }
      },
      "animation": {
        "type": "array",
        "maxItems": 20,
        "items": {
          "type": "object",
          "required": ["element", "preset"],
          "properties": {
            "element": {"type": "string", "maxLength": 40},
            "preset": {"type": "string", "maxLength": 20},
            "start": {"type": "string", "maxLength": 10},
            "duration": {"type": "number"},
            "pause": {"type": "number"}
          }
        }
      }
    }
  }'::jsonb,
  true
where not exists (
  select 1 from public.prompt_templates where code = 'ad_scene' and version = 1
);

-- ---------------------------------------------------------------------------
-- Стокові фото серед файлів простору
-- ---------------------------------------------------------------------------

alter table public.assets
  drop constraint if exists assets_origin_check;

alter table public.assets
  add constraint assets_origin_check check (origin in ('upload', 'generated', 'stock'));

alter table public.assets
  add column if not exists source_provider text,
  add column if not exists source_external_id text,
  add column if not exists source_author text,
  add column if not exists source_url text;

alter table public.assets
  drop constraint if exists assets_source_provider_check;

alter table public.assets
  add constraint assets_source_provider_check check (source_provider is null or source_provider in ('pexels'));

-- Джерело вказується тоді й тільки тоді, коли файл узято зі стоку.
alter table public.assets
  drop constraint if exists assets_stock_source_check;

alter table public.assets
  add constraint assets_stock_source_check check (
    case
      when origin = 'stock' then
        source_provider is not null
        and source_external_id is not null
        and char_length(btrim(source_external_id)) between 1 and 64
        and source_url is not null
        and source_url like 'https://%'
        and char_length(source_url) <= 500
        and (source_author is null or char_length(btrim(source_author)) between 1 and 200)
      else
        source_provider is null
        and source_external_id is null
        and source_author is null
        and source_url is null
    end
  );

comment on column public.assets.origin is 'upload — файл завантажив користувач, generated — зображення створила AI-модель, stock — фото зі стокової бібліотеки.';
comment on column public.assets.source_provider is 'Стокова бібліотека, з якої взято фото (лише для origin = stock).';
comment on column public.assets.source_external_id is 'Ідентифікатор фото в стоковій бібліотеці.';
comment on column public.assets.source_author is 'Автор фото, якого слід вказувати поруч із зображенням.';
comment on column public.assets.source_url is 'Сторінка фото в стоковій бібліотеці: за нею перевіряється ліцензія.';

-- «Де в просторі використано це фото» і «які стокові фото є в просторі».
create index if not exists assets_stock_source_idx
  on public.assets (workspace_id, source_provider, source_external_id)
  where origin = 'stock';
