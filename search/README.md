# Search для учебной базы знаний

Search индексирует PDF, JPEG, PNG, DOCX и заметки. Для PDF сохраняется номер страницы с 1. PyMuPDF читает текстовый слой, Tesseract распознаёт сканы и фото на русском и английском, python-docx обходит основной текст и таблицы, включая вложенные. При пустом результате или недоступности OCR материал получает статус `ready` и находится по названию, предмету, тегу или автору. Ошибка чтения оригинала выставляет `failed`.

Тег и автор опциональны при индексации. Материал без тега доступен по тексту и заполненным метаданным. При редактировании карточки Search индексирует текущие значения, включая сброс автора или тега. Импортированная копия индексируется по своим метаданным в базе получателя.

PostgreSQL выполняет полнотекстовый поиск с русской и английской морфологией. ONNX-модель [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) вычисляет эмбеддинги, а pgvector сравнивает их по косинусной близости. В MVP векторное сравнение точное в пределах запрошенной базы. Search объединяет два ранжированных списка и возвращает до 30 материалов. Для коротких цифровых страниц PDF модель учитывает и полный текст, и объясняющие абзацы, чтобы заголовки и подписи графиков меньше влияли на место страницы. Точный поиск по полному тексту не изменён. Миграция 002 фоново обновляет эмбеддинги ранее загруженных PDF, не скрывая текущую выдачу. Для PDF можно получить до трёх найденных страниц. Для совпадения только по метаданным `page` и `snippet` равны `null`.

## Запуск в Docker

Распакуйте `search.zip` и `backend.zip` в один каталог. Выполняйте команды из этого каталога, где рядом лежат `search/` и `backend/`. Сначала соберите образы и заведите пустые базы для Backend и Search.

```sh
docker build -t mvp-backend ./backend
docker build -t mvp-search ./search
docker network create mvp-study
docker run --rm -d --name mvp-study-db --network mvp-study \
  -e POSTGRES_USER=mvp -e POSTGRES_PASSWORD=mvp pgvector/pgvector:pg17

# Дождитесь сообщения accepting connections.
docker exec mvp-study-db pg_isready -U mvp
docker exec mvp-study-db createdb -U mvp users
docker exec mvp-study-db createdb -U mvp documents

docker volume create mvp-study-originals
docker run --rm --user 0:0 -v mvp-study-originals:/storage \
  --entrypoint chown mvp-search 10001:10001 /storage

docker run --rm -d --name mvp-study-backend --network mvp-study \
  -p 127.0.0.1:8000:8000 -v mvp-study-originals:/storage \
  -e USERS_DATABASE_URL=postgresql://mvp:mvp@mvp-study-db:5432/users \
  -e DOCUMENTS_DATABASE_URL=postgresql://mvp:mvp@mvp-study-db:5432/documents \
  -e SEARCH_URL=http://search:8001 mvp-backend

# После ответа Backend с кодом 200 запустите Search.
curl -fsS http://127.0.0.1:8000/health
docker run --rm -d --name mvp-study-search --network mvp-study --network-alias search \
  -v mvp-study-originals:/storage:ro \
  -e DOCUMENTS_DATABASE_URL=postgresql://mvp:mvp@mvp-study-db:5432/documents mvp-search

docker exec mvp-study-search python -c \
  'from urllib.request import urlopen; print(urlopen("http://127.0.0.1:8001/health").read().decode())'
```

Для Compose используйте `build: ./search`, внутренний порт `8001`, общий том с `:ro` и `SEARCH_URL=http://search:8001` у Backend. Откройте HTTP-порт Search только внутри сети сервисов. Миграция Search выполняется при запуске контейнера после таблиц `public.materials`, `public.subjects` и `public.tags`. Роли миграции нужна возможность создать расширение `vector` и поисковую схему в `documents`. Образ содержит модель с фиксированной ревизией и загружает её при сборке.

## Запуск вне Docker

Понадобятся Python 3.13, PostgreSQL с pgvector, Tesseract с языками `rus` и `eng` и выполненные миграции Backend. Из `search/`:

```sh
python3.13 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
set -a
. ./.env
set +a
python -m app.download_model
python -m app.migrate
uvicorn app.main:app --host 127.0.0.1 --port 8001
```

| Переменная | Значение |
| --- | --- |
| `DOCUMENTS_DATABASE_URL` | DSN `documents`, той же базы, что использует Backend |
| `STORAGE_ROOT` | Корень общего тома. По умолчанию `/storage` |
| `SEARCH_MODEL_DIR` | Каталог с моделью ONNX и токенизатором. В образе `/opt/multilingual-e5-small`, вне Docker `.model` |
| `SEARCH_MODEL_THREADS` | Число потоков ONNX для одной операции. По умолчанию `2` |
| `SEARCH_MIN_SIMILARITY` | Нижний порог косинусной близости для векторных совпадений, от `0` до `1`. По умолчанию `0.84` |
| `OCR_TIMEOUT_SECONDS` | Общий тайм-аут локального прохода и его возможного повторного запуска (для компактного снимка с раздробленным текстом). По умолчанию `20` секунд |
| `YANDEX_API_KEY`, `YANDEX_FOLDER_ID` | Задайте VISION_OCR_ENABLED=true и обе переменные, чтобы отправлять фото и растровые страницы на [Yandex Vision OCR](https://aistudio.yandex.ru/ru/docs/vision/operations/ocr/text-detection-handwritten) для распознавания рукописей. При сбое используется результат Tesseract |

## Внутренний API

`POST /internal/index` принимает JSON с UUID `workspace_id` и `material_id`. Возвращает `202` после записи задачи в PostgreSQL и `404` для отсутствующего материала или несовпадающей базы. Повторный вызов заменяет ожидающую задачу. Воркер заменяет весь набор фрагментов в одной транзакции и сверяет `index_revision` с Backend, чтобы более ранняя задача не перезаписала новую версию. Принятые задачи сохраняются при перезапуске Search.

`POST /internal/search` принимает JSON с UUID `workspace_id` и строкой `query` до 1000 символов и необязательным `folder_ids`. Гостевую выдачу сначала ограничивают живым содержимым разрешённых папок; публичный Backend перепроверяет совпадения. Ответ имеет вид `{"items":[{"material_id":"…","page":2,"snippet":"…"}]}`. Для пустого запроса или отсутствия совпадений возвращается `{"items":[]}`. Backend проверяет сессию, передаёт разрешённый UUID базы и дополняет совпадения полями публичного API.

## Проверки

Из каталога, содержащего `search/` и `backend/`, после Docker-запуска выше создайте две отдельные БД для тестов. Тесты прогоняют миграции Backend и Search и добавляют тестовые аккаунты и материалы.

```sh
docker exec mvp-study-db createdb -U mvp users_test
docker exec mvp-study-db createdb -U mvp documents_test

docker run --rm --user 0:0 --network mvp-study -v "$PWD:/repo:ro" -w /repo \
  -e TEST_USERS_DATABASE_URL=postgresql://mvp:mvp@mvp-study-db:5432/users_test \
  -e TEST_DOCUMENTS_DATABASE_URL=postgresql://mvp:mvp@mvp-study-db:5432/documents_test \
  --entrypoint sh mvp-search -c \
  'pip install -r backend/requirements.txt -r search/requirements-dev.txt &&
   python -m pytest -q -p no:cacheprovider search/tests &&
   ruff check --no-cache search/app search/tests'
```

Перечень сценариев: [карта проверок MVP](../deploy/MVP-verification.md). Языки локального OCR: rus и eng. Синтетические снимки подтверждают поиск по читаемой рукописной подписи, но не точное распознавание формул. Реальные конспекты не использовались; Vision OCR не включали.
