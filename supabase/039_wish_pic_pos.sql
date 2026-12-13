-- Обновление 39: картинку желания можно сдвигать и ставить фоном страницы (Юля, 13.12.2026; эскиз «Эскиз желаний — фон и сдвиг 13.12.html»).
-- Запускает Claude скриптом baza.mjs. Можно запускать повторно. Старые данные не трогает: только новые колонки.

-- Какая часть картинки видна: проценты по ширине и высоте (0 — левый/верхний край, 100 — правый/нижний).
-- Пусто — середина. Одна позиция на полосу-шапку, фон страницы и плитку на общем экране.
alter table wishes add column if not exists pic_x smallint check (pic_x between 0 and 100);
alter table wishes add column if not exists pic_y smallint check (pic_y between 0 and 100);

-- Картинка на фон открытого желания (затемнённая, вариант А). По умолчанию включено; выключается в меню 🖼 у каждого желания.
alter table wishes add column if not exists pic_bg boolean not null default true;
