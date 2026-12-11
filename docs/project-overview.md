# Обзор проекта js-fastify-blog

Документ описывает стек, устройство базы и миграций, переводы интерфейса и запуск тестов. Составлен по состоянию репозитория на коммите `39dc816` (11 декабря 2026), затем дополнен описанием комментариев к статьям.

## 1. Назначение и стек

Блог на Fastify с серверным рендерингом: статьи, формы, ORM, локализация. Используется как пример приложения из нескольких модулей и как учебный проект для курсов по Docker, Vagrant и деплою.

### Рантайм и инструменты

- Node.js **26** (`engines` в `package.json`, `mise.toml`).
- pnpm **12.6.0** (`packageManager`, `pnpm-workspace.yaml`), ESM (`"type": "module"`).
- Fastify **5**, запуск через `fastify-cli start` (`pnpm dev` / `pnpm start`, адрес `0.0.0.0:8080`).
- Eta **4** как шаблонизатор (`@fastify/view`).
- Drizzle ORM **0.45**, drizzle-kit, drizzle-zod, Zod **4**.
- i18next **26**.
- PostgreSQL; локально — **PGlite** (`@electric-sql/pglite`, Postgres в WebAssembly внутри процесса), для настоящего сервера — драйвер `pg`.
- Tailwind CSS **4** через Vite **8**. Клиентского JS нет: точка входа сборки — `src/styles.css`.
- Vitest **4**, oxlint + oxfmt (канон Хекслета), mise для версий.

### Плагины Fastify

Регистрируются в `server/plugin.js`:

- `@fastify/sensible`;
- `@fastify/formbody` с парсером `qs`;
- `@hexlet/fastify-method-override` (форк);
- `@fastify/secure-session`;
- `@fastify/flash`;
- `@fastify/static` (префикс `/assets/`, корень `dist/`);
- `@fastify/view`.

### Устройство приложения

- Точка входа — `server/plugin.js`: регистрирует плагины, инициализирует i18next, поднимает шаблоны, статику, маршруты и хук `preHandler`.
- `server/routes/*` — функции, регистрирующие именованные маршруты: `root`, `articles`, `article`, `newArticle`, `editArticle`, `articleComments`.
- `server/plugins/reverse.js` — собственный аналог заброшенного `fastify-reverse-routes`. Реестр маршрутов хранится **на инстансе приложения** (хук `onRoute`), поэтому повторный подъём приложения в тестах не падает на «Route with name root already registered». Даёт `app.reverse(name, params)`.
- `server/helpers/index.js` — хелперы для шаблонов: `route`, `t`, `getAlertClass`, `formatDate`.
- `reply.render(view, locals)` — декоратор ответа, добавляющий `reply` и локальные переменные.
- Статьи и комментарии: `server/routes/articles.js` (CRUD статей, PATCH/DELETE через `_method`, `POST /articles/:id/comments`). Валидация — `server/validators/article.js` и `server/validators/comment.js`: схемы выводятся из таблиц через `createInsertSchema`, у комментариев добавлен `trim().min(1)`; ошибки приводятся к виду `{ path, message }` общим `formatErrors` для миксинов форм.
- Шаблоны: `server/views/layouts/application.eta`, `server/views/root`, `server/views/articles/{index,new,edit,show}`, миксины `input`, `textarea`, `submit`, `buttonTo`, `article`, `comments`.
- Сборка ассетов: `pnpm run build` (Vite + Tailwind, вывод в `dist/main.css`).
- Docker: двухстадийный `Dockerfile` (builder с зависимостями и сборкой, затем `pnpm prune --prod`; финальный образ запускает fastify-cli напрямую на порту 3000).

## 2. База данных и миграции

### Схема

Одна схема — PostgreSQL (`db/schema/index.js`). Таблица `articles`:

| Колонка | Тип | Ограничения |
| --- | --- | --- |
| `id` | `integer` | PK, `generatedAlwaysAsIdentity()` |
| `title` | `text` | `NOT NULL` |
| `content` | `text` | `NOT NULL` |
| `created_at` | `timestamp` | `NOT NULL DEFAULT now()`, в JS `mode: "string"` |
| `updated_at` | `timestamp` | `NOT NULL DEFAULT now()`, в JS `mode: "string"` |

Таблица `comments`:

| Колонка | Тип | Ограничения |
| --- | --- | --- |
| `id` | `integer` | PK, `generatedAlwaysAsIdentity()` |
| `article_id` | `integer` | `NOT NULL`, FK → `articles.id`, `ON DELETE CASCADE` |
| `author_name` | `text` | `NOT NULL` |
| `body` | `text` | `NOT NULL` |
| `created_at` | `timestamp` | `NOT NULL DEFAULT now()`, в JS `mode: "string"` |

По `article_id` есть индекс `comments_article_id_idx`. Комментарии удаляются каскадно вместе со статьёй.

Колонки в snake_case намеренно: так их создала первая миграция, и существующая база должна оставаться читаемой.

### Выбор подключения (`server/plugins/db.js`)

1. Есть `DATABASE_URL` → `pg.Pool` + `drizzle-orm/node-postgres`.
2. Иначе есть `DATABASE_HOST` → строка собирается из `DATABASE_USERNAME`, `DATABASE_PASSWORD`, `DATABASE_PORT` (по умолчанию 5432), `DATABASE_NAME`.
3. Иначе → PGlite:
   - файловая база в `./database` (каталог в `.gitignore` и `.dockerignore`);
   - либо путь из `DATABASE_PATH`;
   - в `NODE_ENV=test` — **в памяти**, `path = undefined`.

### Миграции

- Каталог `db/migrations`, формат drizzle-kit. Две миграции: `0000_first_carlie_cooper.sql` (статьи) и `0001_abandoned_hellfire_club.sql` (комментарии), плюс `meta/_journal.json` (version 7, dialect `postgresql`) и snapshots.
- Генерация: `pnpm run db:generate` (`drizzle.config.js`; подключение к базе для генерации не нужно).
- Применение: **автоматически на старте** плагина — `migrate()` соответствующего диалекта вызывается до декорации `app.db`. Это сделано, чтобы код и схема не разъезжались.
- `app.db` и `app.schema` декорируются на инстанс приложения; хук `onClose` закрывает pool или PGlite.
- Исторически диалектов было два (sqlite + postgres), и поддерживались две схемы и два набора миграций; сейчас диалект один.

## 3. Переводы интерфейса

- Ресурсы — `server/locales/en.js` и `server/locales/ru.js`. Структура: `{ translation: { ... } }`, ключи `appName`, `layouts.*`, `views.article.*`, `views.articles.*`, `views.comment.*`, `views.comments.*`, `views.welcome.*`, `flash.*`.
- `i18next.init` вызывается **один раз при старте плагина**: `lng: "en"`, `fallbackLng: "ru"`, `debug` в development.
- Язык фиксирован английским; русский используется только как fallback для отсутствующих ключей. Определения языка по заголовку, куке или URL нет; `<html lang="en">` захардкожен.
- Доступ к переводам: в шаблонах через `it.t(key)` (хелпер), в маршрутах — напрямую `i18next.t(...)` для flash-сообщений.
- i18next — модульный синглтон, состояние общее на процесс; в тестах инициализируется повторно при каждом `init`, это допустимо.

### Замечания по согласованности

- В `en.js` нет секции `flash.session`, а в `ru.js` она есть (наследие аутентификации).
- В `ru.js` нет `flash.articles.*`, которое есть в `en.js`.
- Секции `flash.*` маршрутами фактически не используются: сообщения берутся из `views.article.{create,edit,delete}.{success,error}` и `views.comment.create.{success,error}`.
- Тексты ошибок Zod не переводятся (стандартные английские сообщения).
- `reply.locals.isAuthenticated` вызывает `req.isAuthenticated()`, но такого декоратора нигде нет; в шаблонах он не используется — латентный код.

## 4. Тесты

### Запуск

- `make test` → `NODE_ENV=test pnpm --silent test` → `vitest run`.
- Прямой запуск: `pnpm test`.
- Линт: `make lint` (oxlint + `oxfmt --check`).

### Конфигурация

`vitest.config.js`:

- окружение `node`;
- `setupFiles: ["dotenv/config"]`;
- `fileParallelism: false`;
- исключены `node_modules`, `dist`, `__tests__/helpers`.

### Как устроены тесты

- Тестовых файла два: `__tests__/app.test.js` (статьи) и `__tests__/comments.test.js` (комментарии).
- `beforeAll`: создаётся `fastify({ logger: { target: "pino-pretty" } })`, затем вызывается `init(app)`.
- Запросы идут через `app.inject` — без сети.
- `afterAll`: `app.close()`.
- База в тестах: `NODE_ENV=test` → PGlite **в памяти**, без файла; миграции накатываются при `init`. Это сделано, чтобы прогоны не копили строки.
- В `comments.test.js` перед каждым тестом удаляются `comments`, затем `articles`; в `app.test.js` очистки по-прежнему нет — это остаётся отдельной задачей.

### Что проверяется

- ответы 200 и 404;
- список, создание, показ, обновление и удаление статей;
- подмена методов через `_method` (patch/delete);
- 404 для POST без `_method`;
- показ комментариев только у своей статьи, empty state, создание комментария, валидация пустого тела, 404 для несуществующей статьи, каскадное удаление, экранирование HTML и порядок `created_at ASC`.

### Важная деталь

`dotenv/config` подгружает `.env`. Если после `make prepare-env` в `.env` останется раскомментированный `DATABASE_URL` из `.env.example`, тесты пойдут не в PGlite, а в указанный сетевой Postgres. В текущем состоянии репозитория `.env` отсутствует.

### CI

`.github/workflows/nodeci.yml` на push/PR в `main`: `make install` → `make lint` → `make test`, Node 26 через mise. Есть отдельные workflow для автослияния Dependabot и проверки conventional-commit заголовка PR.
