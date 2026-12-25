# UniCloud · Сервер

[Запуск всех сервисов](../docs/SETUP.md) · [API папок](../docs/SMART-FOLDERS.md#api) · [Тесты](../docs/TESTING.md#сервер-и-поиск)

FastAPI обслуживает `/api` на порту 8000. Сессия аккаунта даёт доступ на запись в личную базу. Обмен ссылки выдаёт отдельную сессию чтения библиотеки или одной папки. Она сохраняется при входе в аккаунт, поэтому получатель может импортировать материалы из открытой базы в свою. Сессии живут семь дней. Отзыв ссылки прекращает чтение, поиск, открытие файлов и импорт по этой ссылке.

## Локальный запуск

Из каталога `backend/` запустите PostgreSQL 17 с pgvector. Если у вас уже есть сервер PostgreSQL, пропустите создание контейнера и укажите адреса своих баз в окружении. Для новой локальной базы используйте отдельный терминал. Временный контейнер удалится вместе с данными при остановке.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
docker run --rm -d --name unicloud-db \
  -e POSTGRES_USER=unicloud -e POSTGRES_PASSWORD \
  -p 127.0.0.1:5432:5432 pgvector/pgvector:pg17
```

Дождитесь ответа `accepting connections` от `docker exec unicloud-db pg_isready -h 127.0.0.1 -U unicloud`. Создайте базы и настройте приложение в том же терминале.

```sh
docker exec unicloud-db createdb -U unicloud users
docker exec unicloud-db createdb -U unicloud documents
export USERS_DATABASE_URL="postgresql://unicloud:$POSTGRES_PASSWORD@127.0.0.1:5432/users"
export DOCUMENTS_DATABASE_URL="postgresql://unicloud:$POSTGRES_PASSWORD@127.0.0.1:5432/documents"
export STORAGE_ROOT="$(mktemp -d)"
export PUBLIC_BASE_URL=http://127.0.0.1:5173
export SEARCH_URL=http://127.0.0.1:8001
```

Для локального [сервиса поиска](../search/README.md#запуск-вне-docker) понадобятся те же значения `DOCUMENTS_DATABASE_URL` и `STORAGE_ROOT`. Остальные параметры перечислены в [примере окружения](.env.example). Для запуска сервера выполните

```sh
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m app.migrate
uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Проверка запуска доступна на [GET /health](http://127.0.0.1:8000/health), схема API — в [OpenAPI UI](http://127.0.0.1:8000/docs). Для запросов из локального Swagger UI укажите `PUBLIC_BASE_URL=http://127.0.0.1:8000`. Для браузера через Vite укажите адрес Vite, например `http://127.0.0.1:5173`, и проксируйте `/api` в Backend.

Без запущенного Search можно проверить аккаунты, загрузку, выдачу, ссылки, импорт и редактирование. Поиск вернёт 503, а при отказе в постановке индексации статус материала станет `failed`. Повторная отправка полей через PATCH повторно ставит материал с этим статусом в очередь.

## Подключение к Compose

Соберите образ из каталога `backend/` командой `docker build -t unicloud-backend .`. Контейнер применяет миграции `users` и `documents` при старте и затем слушает порт 8000. PostgreSQL должен принимать соединения, а обе базы должны уже существовать.

| Переменная | Значение |
|---|---|
| `USERS_DATABASE_URL` | DSN базы `users`, например `postgresql://unicloud:password@postgres:5432/users` |
| `DOCUMENTS_DATABASE_URL` | DSN базы `documents`, например `postgresql://unicloud:password@postgres:5432/documents` |
| `STORAGE_ROOT` | Корень закрытого тома оригиналов. По умолчанию `/storage` |
| `SEARCH_URL` | Внутренний адрес Search. По умолчанию `http://search:8001` |
| `SEARCH_TIMEOUT_SECONDS` | Тайм-аут HTTP-запроса к Search. По умолчанию 5 секунд, в Compose 15 секунд |
| `PUBLIC_BASE_URL` | Публичный origin фронтенда для ссылок `/share/{token}` и проверки origin изменяющих запросов |
| `COOKIE_SECURE` | `true` при HTTPS, `false` для локального HTTP |
| `MAX_UPLOAD_BYTES` | Максимальный размер файла. По умолчанию 50 МиБ |

- Смонтируйте один именованный том для Backend на запись и для Search с `:ro`. Backend запускается с UID/GID 10001, которому нужна запись в корень тома. В карточке БД `storage_key` хранится как `{workspace_id}/{material_id}.{file_type}`. В браузер передаётся только `open_url`.
- Backend создаёт `public.subjects`, `public.tags` и `public.materials` в `documents`. Связи с предметом и тегом учитывают `workspace_id`. Search применяет свои миграции после появления этих таблиц, читает необязательный тег через `LEFT JOIN` и обновляет `materials.status`. Для заметок текст лежит в `materials.note_text`.
- `POST /internal/index` получает `workspace_id` и `material_id` после записи материала. Backend ожидает 202. После принятия задачи Search выставляет конечный статус. Импорт новой копии и изменение любого поля метаданных также вызывают индексацию.
- `POST /internal/search` получает `workspace_id` и `query`. Backend принимает массив совпадений или объект `{"items": [...]}` с совпадениями, проверяет их принадлежность базе и сохраняет порядок Search.

## Материалы, теги и импорт

- `GET …/tags` возвращает личные теги выбранной базы. В новой базе список пуст. Владелец создаёт тег через `POST …/tags` с телом `{"name":"Мой тег"}` и получает `{id,name}`. Новый тег возвращается с 201, существующий одноимённый тег — с 200. Имена сравниваются без учёта регистра.
- При загрузке multipart поле `tag_id` можно опустить. В карточке `tag_id` принимает строку или `null`. `PATCH …/materials/{id}` принимает любую комбинацию `title`, `author`, `subject_id` и `tag_id`. Значение `null` очищает автора или тег. Предмет и тег проверяются в базе владельца.
- Фронтенд обрабатывает `/share/{token}` и вызывает `POST /api/share/{token}/accept`. Cookie аккаунта и чтения передаются с запросами на тот же origin. Для `POST …/imports` достаточно тела `{"source_workspace_id":"…","items":[{"material_id":"…"}]}`. Копия сохраняет исходные заголовок и автора. Backend переиспользует или создаёт предмет и личный тег по имени. Если у оригинала тега нет, копия остаётся без тега. Явные `subject_id` запроса и `title` элемента поддерживаются.
- `POST …/imports` возвращает `{"items":[…]}` в порядке запроса. При совпадении возвращается ID существующего материала, а его метаданные сохраняются. Новые копии имеют `is_imported: true`. `GET …/materials` сортирует карточки от новых к старым, поэтому для папки «Недавно скопированные» достаточно отфильтровать этот список по `is_imported`.
- Миграция `documents/004_personal_tags_and_optional_material_tag.sql` переносит использованные общие теги в базы владельцев. При совпадении она переиспользует существующий личный тег, затем удаляет общие теги. Материалы сохраняются, а принадлежность тега базе проверяется внешним ключом.

## Тесты

Для общей проверки используйте [отдельный Compose с тестовой PostgreSQL](../docs/TESTING.md#сервер-и-поиск). Для прогона только серверных тестов в локальном окружении остановите Uvicorn и выполните команды ниже в том же терминале. Тестовые базы создаются один раз.

```sh
docker exec unicloud-db createdb -U unicloud users_test
docker exec unicloud-db createdb -U unicloud documents_test
python -m pip install -r requirements-dev.txt
export TEST_USERS_DATABASE_URL="postgresql://unicloud:$POSTGRES_PASSWORD@127.0.0.1:5432/users_test"
export TEST_DOCUMENTS_DATABASE_URL="postgresql://unicloud:$POSTGRES_PASSWORD@127.0.0.1:5432/documents_test"
python -m pytest -q
ruff check app tests
```

Тесты дважды применяют миграции каждой БД и запускают Backend с PostgreSQL и временным каталогом оригиналов. Search подменяется на уровне HTTP. Проверяются обновление базы с общими тегами, права двух аккаунтов и гостя, загрузка без тега, частичное редактирование, HTTP Range, выдача поисковых совпадений, импорт с переносом метаданных, дедупликация, откат пакета и независимость копии.

[Проверка с реальным API](../docs/TESTING.md#проверка-с-реальным-api) охватывает поиск по PDF, импорт и переименование. [Порядок обновления базы](../docs/SMART-FOLDERS.md#postgresql-и-безопасная-эксплуатация) описывает миграции для папок и ссылок.
