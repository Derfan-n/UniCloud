# Search для учебной базы знаний

Ветка `mvp/search` поверх `mvp/backend`. Изменения находятся в `search/`.

## Что реализовано

- Индексация PDF по страницам, OCR сканов и фото JPEG/PNG через Tesseract `rus+eng`, извлечение текста и таблиц DOCX, индексация заметок. При пустом или недоступном OCR работают метаданные.
- Гибридная выдача PostgreSQL FTS и pgvector с моделью multilingual-e5-small. Результат включает ID материала, страницу PDF при совпадении по содержимому и текстовый фрагмент.
- `POST /internal/index` сохраняет задачу в PostgreSQL, `POST /internal/search` ищет в переданной учебной базе. Переиндексация атомарно заменяет фрагменты. Проверка `index_revision` защищает новое название при конкурирующих задачах.

## Запуск

```sh
docker build -t mvp-search ./search
```

Запустите PostgreSQL 17 с `pgvector` и примените миграции Backend к `documents`. Подключите Search к той же `DOCUMENTS_DATABASE_URL`, смонтируйте том оригиналов в `/storage:ro` и задайте Backend `SEARCH_URL=http://search:8001`. Search применяет свою миграцию при старте и отвечает на `GET /health`. Полные команды для запуска обоих сервисов и тестовой БД приведены в [search/README.md](search/README.md).

## Результаты проверок

| Команда или сценарий | Результат |
| --- | --- |
| `python -m pytest -q -p no:cacheprovider search/tests` | 10 тестов прошли на PostgreSQL 17, pgvector, реальной модели E5 и Tesseract `rus+eng` |
| `cd backend && python -m pytest -q -p no:cacheprovider` | 12 регрессионных тестов Backend прошли |
| `ruff check --no-cache search/app search/tests` | Проверка прошла |
| Штатный запуск образа Search и HTTP-проверка с Backend | Выдача страницы 2 и оригинала PDF, импорт, поиск после переименования, изоляция баз и повторное принятие задачи прошли |

Тесты также проверяют растровый PDF, вложенную таблицу DOCX, JPEG, PNG, длинную заметку, поиск по тегу и автору, запрос с совпадением только по смыслу, метаданные при недоступном OCR и замену фрагментов после ошибки чтения. Тестирование Yandex Vision OCR на реальных рукописях требует ключа и образцов.
