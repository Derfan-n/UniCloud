# UniCloud · Проверка приложения

[Запуск](SETUP.md) · [Карта тестов](#карта-тестов) · [Проверка с реальным API](#проверка-с-реальным-api)

Команды рассчитаны на macOS и Linux. Начинайте каждый раздел из корня репозитория. Сценарии с реальным API создают аккаунты, загружают материалы и проверяют удаление. Для них нужна отдельная база.

## Сервер и поиск

Тестам нужен образ Search с моделью поиска и Tesseract. Соберите его отдельно или подставьте имя уже собранного образа в `SEARCH_IMAGE`.

```sh
docker build -t unicloud-search-test ./search
docker compose -p unicloud-check -f compose.test.yaml build --build-arg SEARCH_IMAGE=unicloud-search-test:latest tests
docker compose -p unicloud-check -f compose.test.yaml up --no-build --exit-code-from tests
```

[Тестовый Compose](../compose.test.yaml) поднимает PostgreSQL во временной файловой системе. После проверки остановите тестовые контейнеры.

```sh
docker compose -p unicloud-check -f compose.test.yaml down
```

## Интерфейс

Нужны Node.js 24, npm, Google Chrome и свободный порт 5173. Playwright запускает Vite и подменяет ответы API. Если задана переменная `TEST_URL`, перед этим прогоном сбросьте её.

```sh
cd frontend
npm ci
npm run build
unset TEST_URL
npm test
```

Для Chromium можно выполнить `npx playwright install chromium` и задать `CHROME_CHANNEL=chromium`. Команда `SHOTS=1 npm test` обновляет снимки библиотеки, гостевого доступа и подсказок в `frontend/screenshots/`.

## Поиск и обмен материалами

[Скрипт проверки](../deploy/rehearse.sh) запускает отдельный проект Docker Compose на порту 15180. Он проверяет загрузку пяти форматов, поиск, гостевую ссылку, импорт, отсутствие дублей и сохранность копии после отзыва доступа. При выходе скрипт удаляет созданные им контейнеры и тома.

```sh
python3 -m venv .venv-rehearsal
. .venv-rehearsal/bin/activate
python -m pip install httpx==0.28.1
sh deploy/rehearse.sh --semantic-first
```

Для вопроса «Как узнать, из каких колебаний складывается сигнал?» с параметром `--semantic-first` сразу открывается вторая страница [лекции](../examples/signals.pdf). В режиме `--semantic` достаточно найти её среди трёх предложенных страниц. Если порт занят, задайте другой через `POLKA_REHEARSAL_PORT`.

## Проверка с реальным API

Сначала установите зависимости интерфейса и подготовьте окружение Python с `httpx` по инструкциям выше. Выберите свободный порт. Выполняйте весь раздел в одном отдельном окне терминала. Случайное имя проекта отделяет тестовые базы и файлы от рабочей библиотеки.

```sh
project="unicloud-test-$(openssl rand -hex 6)"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export POLKA_PORT=15227
export PUBLIC_BASE_URL="http://127.0.0.1:$POLKA_PORT"
docker compose --env-file /dev/null -p "$project" up -d --build --wait --wait-timeout 240
```

После успешного запуска проверьте [папки и ссылки](SMART-FOLDERS.md#сценарий-лр4), затем запустите браузерные сценарии.

```sh
TEST_URL="$PUBLIC_BASE_URL" .venv-rehearsal/bin/python -B deploy/smart_folders_acceptance.py
(cd frontend && TEST_URL="$PUBLIC_BASE_URL" npm run test:api)
```

Чтобы переснять вход, загрузку, импорт, папки, поиск и просмотр PDF, добавьте `SHOTS=1` перед `npm run test:api` в команде выше. Для поиска и просмотра тест использует [лекцию UniCloud](../examples/signals.pdf).

Завершите тестовый проект в том же терминале. Команда удаляет его данные. Сохраняйте параметр `-p` и сгенерированное имя проекта.

```sh
docker compose --env-file /dev/null -p "${project:?}" down --volumes
unset project POSTGRES_PASSWORD POLKA_PORT PUBLIC_BASE_URL
```

## Карта тестов

| Функция | Сценарий работы | Сценарий ошибки или регрессии |
| --- | --- | --- |
| Новая база без готовых тегов, загрузка без тега и перенос использованных тегов | `test_tag_migration_preserves_existing_materials`, HTTP-приёмка и Chrome | `test_metadata_patch_reindexes_and_clears_optional_fields` |
| Предпросмотр Word | Chrome проверяет текст, таблицу и скачивание только по кнопке | Для повреждённого документа доступен оригинал |
| Копирование без формы и правка в разделе «Недавно скопированные» | Chrome проверяет сохранение с телефона, изменение названия, предмета, тега и автора | `test_patch_material_updates_metadata_and_reindexes_once`, повторное открытие оригинала без изменений |
| Аккаунт, предмет, личные теги | `test_private_tags_and_import`; Chrome «Владелец создаёт тег через фильтр или при добавлении, гость только фильтрует» | `test_session_and_origin`, `test_personal_tag_validation_and_concurrent_deduplication` |
| PDF, JPG, PNG, DOCX и заметки | `test_content_formats` (пять форматов), `test_file_formats_and_ranges` | `test_upload_validation_and_failed_search_enqueue`, `test_ocr_unavailable_still_indexes_metadata` |
| Точный поиск, автор, метаданные | `test_pdf_page_and_metadata_only`, HTTP-запросы «лекции Лычкова» и «преобразование Фурье» | `test_search_checks_workspace_and_preserves_order` (чужой материал исключается), `test_import_rename_and_workspace_isolation` |
| Смысловой выбор страницы PDF | `test_pdf_prose_routes_paraphrases_to_relevant_pages`: два разных запроса ведут на стр. 2; Chrome «Смысловой поиск открывает разные страницы одного PDF» | Два запроса о записи звука и амплитуде в том же параметризованном наборе ведут на стр. 1, а не на стр. 2 |
| Кандидаты страниц и просмотр | `test_pdf_page_candidates_survive_the_public_search_api`, Chrome «Поиск и PDF.js на странице 12» открывает страницу из списка | `test_search_rejects_invalid_candidate_page_from_the_index`; тест точного поиска проверяет отсутствие страницы при совпадении только по метаданным |
| Обновление индекса ранее добавленных PDF | `test_pdf_refresh_migration_keeps_current_index_and_pending_job` | `test_failed_pdf_refresh_preserves_fragments_and_search_status`, тест гонки переименования в `search/tests/test_search.py` |
| Локальное OCR компактного снимка | `test_compact_handwriting_and_formula_are_processed_without_external_ocr` (разбор подписи после повторного прохода) | `test_ocr_retry_timeout_keeps_first_reading`, `test_formula_only_photo_searches_by_metadata`; `test_digital_footer_does_not_hide_raster_page` (PDF с цифровым колонтитулом) |
| Ссылка, отзыв, изоляция баз | `test_two_accounts_guest_and_revocation`, HTTP-приёмка и Chrome с двумя аккаунтами | После отзыва оригинал и новый импорт недоступны; чтение не открывает запись или чужую базу |
| Импорт, переименование, защита от дублей | `test_import_dedupe_rename_and_independent_file`, `test_concurrent_imports_save_one_copy` | `test_import_rolls_back_if_batch_contains_foreign_material`, `test_import_hash_matches_existing_across_subjects` |
| Удаление без потери копии | `test_import_dedupe_rename_and_independent_file` проверяет исчезновение оригинала с диска и доступность копии; Chrome проверяет отмену и подтверждение | `test_two_accounts_guest_and_revocation` отклоняет удаление участником с правом чтения |
| Адаптивность | Chrome: гостевые страницы 1440, 390 и 320 px | Chrome: узкий экран владельца, клавиатура и длинные заголовки без горизонтального переполнения |
| Папки и подсказки | [Карта тестов папок](SMART-FOLDERS.md#карта-автотестов) | Перенос со старым набором файлов и доступ к чужой папке |
| Дружественные ссылки | `test_friend_links_are_account_bookmarks_and_respect_revocation` | После отзыва ссылки сохранённая закладка не даёт доступа |
| Цифровой помощник | `test_source_is_required_and_file_history_is_separate_from_folder`, `test_selected_materials_share_context_and_are_deleted_atomically` | `test_empty_folder_cannot_send_messages_even_after_last_material_is_removed` |

## Границы проверки

- [Серверные тесты ChatGPT](../backend/tests/test_chatgpt.py) используют тестовые ответы. Вход в реальный аккаунт и доступность модели для конкретного тарифа проверяются отдельно.
- [Образцы OCR](../search/tests/ocr_samples.py) синтетические. На тестовых снимках Tesseract прочитал подпись «ГАРМОНИКА СИГНАЛА», но допустил ошибки в обеих формулах. Этот прогон не проверяет реальные рукописи и Yandex Vision.
