# Бэкенд учебной базы знаний

FastAPI обслуживает `/api` на порту 8000. Сессия аккаунта даёт доступ на запись в личную базу. Обмен ссылки выдаёт отдельную сессию чтения одной базы. Она сохраняется при входе в аккаунт, поэтому получатель может импортировать материалы из открытой базы в свою. Сессии живут семь дней. Отзыв ссылки прекращает чтение, поиск, открытие файлов и импорт по этой ссылке.

## Локальный запуск

Из каталога `backend/` запустите PostgreSQL 17 и создайте две БД. Если PostgreSQL уже доступен локально, используйте его адреса в `.env`.

```sh
docker run --rm -d --name mvp-backend-postgres \
  -e POSTGRES_USER=mvp -e POSTGRES_PASSWORD=mvp \
  -p 127.0.0.1:5432:5432 postgres:17-alpine

# Дождитесь, пока команда pg_isready сообщит accepting connections.
docker exec mvp-backend-postgres pg_isready -U mvp -d postgres
docker exec mvp-backend-postgres createdb -U mvp users
docker exec mvp-backend-postgres createdb -U mvp documents

python3.13 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
set -a
. ./.env
set +a
python -m app.migrate
uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Проверка запуска доступна на [GET /health](http://127.0.0.1:8000/health), схема API — в [OpenAPI UI](http://127.0.0.1:8000/docs). Для запросов из локального Swagger UI укажите `PUBLIC_BASE_URL=http://127.0.0.1:8000`. Для браузера через Vite укажите адрес Vite, например `http://localhost:5173`, и проксируйте `/api` в Backend.

Без запущенного Search можно проверить аккаунты, загрузку, выдачу, ссылки, импорт и переименование. Поиск вернёт 503, а при отказе в постановке индексации статус материала станет `failed`. Сохранение заголовка повторно отправляет задачу.

## Подключение к Compose

Соберите образ из каталога `backend/` командой `docker build -t mvp-backend .`. Контейнер применяет обе миграции при старте и затем слушает порт 8000. PostgreSQL должен принимать соединения, а базы `users` и `documents` должны уже существовать.

| Переменная | Значение |
|---|---|
| `USERS_DATABASE_URL` | DSN базы `users`, например `postgresql://mvp:password@postgres:5432/users` |
| `DOCUMENTS_DATABASE_URL` | DSN базы `documents`, например `postgresql://mvp:password@postgres:5432/documents` |
| `STORAGE_ROOT` | Корень закрытого тома оригиналов. По умолчанию `/storage` |
| `SEARCH_URL` | Внутренний адрес Search. По умолчанию `http://search:8001` |
| `SEARCH_TIMEOUT_SECONDS` | Тайм-аут HTTP-запроса к Search. По умолчанию 5 секунд |
| `PUBLIC_BASE_URL` | Публичный origin фронтенда для ссылок `/share/{token}` и проверки origin изменяющих запросов |
| `COOKIE_SECURE` | `true` при HTTPS, `false` для локального HTTP |
| `MAX_UPLOAD_BYTES` | Максимальный размер файла. По умолчанию 50 МиБ |

- Смонтируйте один именованный том для Backend на запись и для Search с `:ro`. Backend запускается с UID/GID 10001, которому нужна запись в корень тома. В карточке БД `storage_key` хранится как `{workspace_id}/{material_id}.{file_type}`. В браузер передаётся только `open_url`.
- Backend создаёт `public.subjects`, `public.tags` и `public.materials` в `documents`. Связи с предметом учитывают `workspace_id`. Search применяет свои миграции после появления этих таблиц, соединяет их по ID и `workspace_id` и обновляет `materials.status`. Для заметок текст лежит в `materials.note_text`.
- `POST /internal/index` получает `workspace_id` и `material_id` после записи материала. Backend ожидает 202. После принятия задачи Search выставляет конечный статус. Импорт новой копии и изменение заголовка также вызывают индексацию.
- `POST /internal/search` получает `workspace_id` и `query`. Backend принимает массив совпадений или объект `{"items": [...]}` с совпадениями, проверяет их принадлежность базе и сохраняет порядок Search.
- Фронтенд обрабатывает `/share/{token}` и вызывает `POST /api/share/{token}/accept`. Cookie аккаунта и чтения передаются с запросами на тот же origin. `POST …/imports` возвращает объект `{"items": [...]}` в порядке запроса. Для уже сохранённого материала `material_id` указывает на существующую копию.
- `GET …/tags` возвращает пять стандартных тегов и теги выбранной базы. Владелец создаёт тег через `POST …/tags` с телом `{"name":"Мой тег"}` и получает `{id,name}`. Новый тег возвращается с 201, существующий одноимённый тег — с 200. Имена сравниваются без учёта регистра. При импорте копия получает тег по имени из базы получателя или новый тег в этой базе.

## Тесты

Используйте тестовые базы PostgreSQL. Отдельные тесты создают аккаунты и материалы, а один сценарий удаляет созданный тестом оригинал.

```sh
docker exec mvp-backend-postgres createdb -U mvp users_test
docker exec mvp-backend-postgres createdb -U mvp documents_test
pip install -r requirements-dev.txt
export TEST_USERS_DATABASE_URL=postgresql://mvp:mvp@127.0.0.1:5432/users_test
export TEST_DOCUMENTS_DATABASE_URL=postgresql://mvp:mvp@127.0.0.1:5432/documents_test
python -m pytest -q
ruff check app tests
```

Тесты дважды применяют миграции каждой БД и запускают Backend с настоящим PostgreSQL и временным каталогом оригиналов. Search подменяется на уровне HTTP. Проверяются вход и выход, права двух аккаунтов и гостя, четыре файловых формата и HTTP Range, выдача и фильтрация поисковых совпадений, отзыв ссылки, импорт по SHA-256, параллельный импорт, откат пакетного импорта, переименование и независимость скопированного файла.

На PostgreSQL 17 прошли все 15 тестов и проверка Ruff. Проверка тегов охватывает обновление базы со старым материалом, изоляцию тегов, одновременное создание и перенос тега при импорте. Собранный Docker-образ применил миграции на пустых базах, ответил на `/health`, сохранил PDF в закрытом томе и выдал его владельцу. Анонимный запрос того же файла получил 404.

При общей сборке нужно проверить с реальным Search запись статусов и фрагментов, переход на найденную страницу PDF и поиск импортированного материала после переименования.
