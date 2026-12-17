# Полка: что показать автотестами

## Запуск

1. **Docker и HTTP.** Установить `httpx==0.28.1` в отдельное окружение, затем выполнить `sh deploy/rehearse.sh --semantic-first`. Скрипт создаёт и удаляет собственный Compose-проект, проверяет два аккаунта и гостя. По запросу «Как узнать, из каких колебаний складывается сигнал?» открывает страницу 2; список страниц — `[2, 1]`.
2. **Backend и Search.** Собрать `docker compose build search`, затем выполнить `docker compose -f compose.test.yaml up --build --exit-code-from tests`. Тесты работают на отдельной PostgreSQL. После проверки остановить тестовый проект: `docker compose -f compose.test.yaml down`.
3. **Браузер Docker.** В `frontend/`: `npm ci`, `npm test` (контракт, Vite), `TEST_URL=http://127.0.0.1:5180 npm run test:api` (Chrome через Nginx и реальный API отдельного тестового экземпляра). Не запускайте тесты на рабочей базе.
4. **Sites локально.** В `sites/polka/`: `npm ci && npm run build && npm run test:browser` (Node.js 26, Chrome). Без Chrome можно запускать `npm test`: браузерные тесты будут пропущены. Хранилища D1/R2 и идентификаторы входа имитируются локально.

## Карта тестов

| Функция | Сценарий работы | Сценарий ошибки или регрессии |
| --- | --- | --- |
| Аккаунт, предмет, личные теги | `test_private_tags_and_import`; Chrome «Владелец создаёт тег через фильтр или при добавлении, гость только фильтрует» | `test_session_and_origin`, `test_personal_tag_validation_and_concurrent_deduplication` |
| PDF, JPG, PNG, DOCX и заметки | `test_content_formats` (пять форматов), `test_file_formats_and_ranges` | `test_upload_validation_and_failed_search_enqueue`, `test_ocr_unavailable_still_indexes_metadata` |
| Точный поиск, автор, метаданные | `test_pdf_page_and_metadata_only`, HTTP-запросы «лекции Лычкова» и «преобразование Фурье» | `test_search_checks_workspace_and_preserves_order` (чужой материал исключается), `test_import_rename_and_workspace_isolation` |
| Смысловой выбор страницы PDF | `test_pdf_prose_routes_paraphrases_to_relevant_pages`: два разных запроса ведут на стр. 2; Chrome «Смысловой поиск открывает разные страницы одного PDF» | Два запроса о записи звука и амплитуде в том же параметризованном наборе ведут на стр. 1, а не на стр. 2 |
| Кандидаты страниц и просмотр | `test_pdf_page_candidates_survive_the_public_search_api`, Chrome «Поиск и PDF.js на странице 12» открывает страницу из списка | `test_search_rejects_invalid_candidate_page_from_the_index`; тест точного поиска проверяет отсутствие страницы при совпадении только по метаданным |
| Обновление индекса ранее добавленных PDF | `test_pdf_refresh_migration_keeps_current_index_and_pending_job` | `test_failed_pdf_refresh_preserves_fragments_and_search_status`, тест гонки переименования в `search/tests/test_search.py` |
| Локальное OCR компактного снимка | `test_compact_handwriting_and_formula_are_processed_without_external_ocr` (разбор подписи после повторного прохода) | `test_ocr_retry_timeout_keeps_first_reading`, `test_formula_only_photo_searches_by_metadata`; `test_digital_footer_does_not_hide_raster_page` (PDF с цифровым колонтитулом) |
| Ссылка, отзыв, изоляция баз | `test_two_accounts_guest_and_revocation`, HTTP-приёмка и Chrome с двумя аккаунтами | После отзыва оригинал и новый импорт недоступны; чтение не открывает запись или чужую базу |
| Импорт, переименование, защита от дублей | `test_import_dedupe_rename_and_independent_file`, `test_concurrent_imports_save_one_copy` | `test_import_rolls_back_if_batch_contains_foreign_material`, `test_import_hash_matches_existing_across_subjects` |
| Удаление без потери копии | `test_import_dedupe_rename_and_independent_file` проверяет исчезновение оригинала с диска и доступность копии; Chrome проверяет отмену и подтверждение | `test_two_accounts_guest_and_revocation` отклоняет удаление участником с правом чтения; Worker-тесты также проверяют удаление файла из R2 только после последней копии и повторную попытку после сбоя |
| Sites: словарь понятий без передачи документов | «Словарь понятий открывает нужное место для перефразированного вопроса» на трёх темах; браузер открывает стр. 2 | «Поиск понятий не заменяет точные ответы и не видит закрытую базу», проверка постороннего запроса в браузере |
| Sites: OCR и индекс | «Браузерный OCR индексирует надпись с фото и не отправляет файл наружу» | «При недоступном браузерном OCR файл остаётся доступен по метаданным» |
| Адаптивность | Chrome: гостевые страницы 1440, 390 и 320 px | Chrome: узкий экран владельца, клавиатура и длинные заголовки без горизонтального переполнения |

## Границы проверки

- **OCR Docker:** проверка Tesseract 5.5.0 с отключённой сетью на двух воспроизводимых синтетических изображениях (`search/tests/ocr_samples.py`). У первого локальный OCR прочитал 2 из 2 слов подписи «ГАРМОНИКА СИГНАЛА» (до повтора слова были раздроблены). Обе формулы прочитаны неточно: `x² + y² = π²` → `х2 4 у? = Tt 2`, `Σ x² = √ y` → `хх? = У`. Поэтому ищите такие снимки по названию или добавляйте текстовую заметку. Реальные рукописи и Yandex Vision здесь не проверялись: никакие документы не отправлены в сторонний OCR.
- **Sites:** точный поиск остаётся первым. Если он пуст, добавленный в исходниках локальный словарь узнаёт отдельные темы; это не E5 и не полный поиск по смыслу. Поддерживаемые привязки — D1 и R2. Локальные тесты используют настоящий Chrome, но не проверяют авторизацию двух реальных ChatGPT-аккаунтов, содержимое облачных хранилищ или опубликованную версию.
