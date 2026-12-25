# Умные папки: демонстрация, API и обновление

## Сценарий ЛР4

1. Создайте тестовый предмет «ИСИТ». Добавьте «Методичка ЛР4.pdf», «Отчёт лабораторная №4.docx» и «Заметки к лабе 4» без папки. Никаких папок система сама не создаёт.
2. Нажмите «Посмотреть» в строке предложений. Исключите заметку, измените название на «ЛР4 — Проектирование» и подтвердите. Два файла появятся в папке, заметка останется в предмете. Следующую «Схему ЛР4.png» можно положить туда по подсказке или оставить вне папки.
3. В предмете сразу видны все материалы с названием папки на карточках. Фильтр «Все папки» переключает общую ленту, конкретную папку и материалы без папки. Внизу ленты откройте отдельную страницу папки и проверьте сетку, список и возврат к предмету. Переносите перетаскиванием или выберите «Переместить» в меню карточки (телефон и клавиатура). Для нескольких карточек включите выбор и используйте панель переноса. При удалении папки карточки и оригиналы возвращаются в предмет.
4. Найдите «ЛР4». В выдаче видны папка и её материалы, даже если материал называется «Методичка». Изменения папок не требуют повторной индексации. Результат по содержимому продолжает открывать страницу PDF.
5. Создайте ссылку в меню папки и откройте её в приватном окне. Гость видит только текущее содержимое папки. Во втором аккаунте сохраните отдельную карточку или папку, повторите импорт, затем отзовите ссылку. Проверьте копии в «Недавно скопированные».

[Алгоритм подсказок и ограничения](smart-folders-rules.md).

## API

Далее `base` = `/api/workspaces/{workspace_id}`. Папка: `{id, subject_id, name, material_count}`. Вложенности нет, имена уникальны для предмета без учёта регистра.

| Маршрут | Контракт |
|---|---|
| `GET base/folders?subject_id=…` | Доступные папки и счётчики; фильтр необязателен. |
| `POST base/folders` | `{subject_id,name}`, возвращает 201 и папку. |
| `PATCH/DELETE base/folders/{id}` | `{name}` для переименования; удаление возвращает материалы в предмет и отдаёт 204. |
| `POST base/folders/move` | `{subject_id,material_ids,request_id,expected_folders?,folder_id?,name?}`. Укажите существующий `folder_id`, название новой папки или ни того ни другого для возврата в предмет. `expected_folders` сопоставляет весь выбранный набор с прежними папками или `null`. Повтор с тем же идентификатором и набором возвращает сохранённый результат; устаревшие состояния и несовместимые повторы не меняют данные. |
| `GET/POST/PATCH base/materials…` | Карточки содержат `folder_id`. На загрузке `folder_id` необязателен, multipart `keep_unfiled=true` фиксирует выбор оставить вне папки. В PATCH явный `folder_id:null` делает то же самое. Смена предмета без выбора новой папки сбрасывает старую папку. Для защиты от устаревшей формы клиент передаёт в PATCH прежние `expected_subject_id` и `expected_folder_id` (включая `null`). При несовпадении сервер возвращает 409 без изменений. |
| `GET base/subjects/{id}/organization` | Доступно владельцу; предложения содержат ID, название, пояснение, список материалов, имеющуюся папку или `null` и признак отсрочки. |
| `POST base/subjects/{id}/organization/{proposalId}` | `{action:"accept"|"dismiss"|"snooze",name?,material_ids?}`. Подтверждение проверяет текущее состояние и делает всё в одной транзакции. Название и выбор применяются только при подтверждении. |
| `GET base/search?q=…` | `{folders,items}`. В материалах есть предмет, имя папки и, когда найдена, страница PDF. Folder-only выдача ограничивается до ранжирования и повторно при сборке карточек. |
| `POST/DELETE base/folders/{id}/share-link` | Создание и отзыв ссылки на текущее содержимое одной папки. Ссылка не даёт прав на соседние папки и материалы. |
| `POST /api/share/{token}/accept` | Возвращает `workspace_id`, для папки также `folder_id`. Открытие новой ссылки на ту же библиотеку заменяет текущий гостевой доступ в этом браузере, вход в свой аккаунт сам по себе доступ не расширяет. |
| `POST base/imports` | `{source_workspace_id,items:[{material_id,title?}]}` или `{source_workspace_id,source_folder_id}`. Возвращает для каждого материала `imported` или `already_exists`. Локальные правки не перезаписываются. Пустая папка или полностью дублирующий импорт не создаёт пустой папки. |

### Импорт в библиотеку с открытыми ссылками

Если в предмете получателя уже есть одноимённая папка с действующей ссылкой, импорт создаёт отдельную папку, например «ЛР4 (копия)». При совпадении имён используется следующий свободный номер. Новые материалы из той же исходной папки попадут в эту копию, пока у неё нет собственной ссылки. Импорт в ранее открытую папку через совпадение имён исключён. Ссылка на **всю библиотеку** по-прежнему открывает все её папки, включая новые.

## PostgreSQL и безопасная эксплуатация

- Docker Compose запускается как раньше. При обновлении Backend накатывает `documents/005_folders.sql`, `documents/006_folder_recommendations.sql`, `documents/007_import_folder_source.sql` и `users/002_folder_share_links.sql` своим штатным мигратором до готовности сервиса. Старые материалы остаются вне папок; идентификаторы, теги и оригиналы не меняются.
- Не используйте `down -v` для обновления рабочей базы. Сохраните резервную копию обеих БД и тома оригиналов; затем пересоберите сервисы обычной командой `docker compose up -d --build --wait`. Миграции вперёд; откат схемы вручную не предусмотрен.
- Предмет и рабочая область папки проверяются составным внешним ключом. Пакетный перенос, подтверждение подсказки и копирование проверяют исходные записи в транзакции. Копии файлов независимы. Проверка существования папки в documents делает её ссылку недействительной после удаления (данные ссылок хранятся отдельно в users).
- Подсказки не подключают новую модель или внешние API. Используется уже извлечённый локальным Search текст. Если в установленной у команды версии отдельно включён внешний OCR, это настройка существующей индексации, а не новая отправка при работе папок.

## Карта автотестов

| Функция | Положительный и граничный сценарии |
|---|---|
| Папки и редактирование | `test_folder_lifecycle_maintains_original_bytes_notes_and_tags`: смена имени и удаление без потери оригинала. `test_folder_names_validate_and_cannot_collide_within_subject`: одноимённые папки в разных предметах, дубликат и пустое имя отклоняются. |
| Перенос и необязательная папка | `test_batch_move_replays_once_and_can_move_between_folders_then_to_subject` и `test_batch_rejects_stale_and_other_subject_without_partial_changes`. `test_material_optional_folder_clears_after_subject_change_and_refuses_mismatch`; в браузере отдельные проверки предзаполнения формы, смены предмета, создания папки на месте, перетаскивания, мобильного выбора и повтора. |
| Умная группировка | `test_numbered_work_variants_and_boundaries`, `test_numbered_new_folder_uses_established_style_not_tag_or_author`, `test_recommends_existing_folder_from_original_filename_only_in_own_subject`, `test_mixed_or_sparse_contents_do_not_classify_custom_folder`, `test_conflicting_work_numbers_and_same_tag_or_author_do_not_group` и `test_late_local_index_uses_only_current_revision_and_ready_material`. |
| Решения по подсказкам | `test_snooze_remains_available_dismiss_survives_login_and_recomputation`, `test_accept_subset_is_idempotent_and_excluded_material_stays_out`, `test_confirm_rejects_stale_and_outside_selection_without_partial_move`, `test_accept_rolls_back_folder_and_all_moves_on_failure`, `test_accept_concurrent_repeat_creates_only_one_folder`, `test_user_choice_to_keep_in_subject_blocks_existing_folder_hint`; браузерные тесты решений и отказа после загрузки. |
| Поиск | `test_search_by_folder_live_updates_and_preserves_pdf_page`, `test_real_folder_search_revalidates_current_membership_and_content` и `test_real_scoped_search_keeps_ranking_within_visible_folder`. |
| Ссылка на папку | `test_folder_link_limits_all_read_views_and_preserves_pdf_page`, `test_folder_link_is_live_and_deleted_folder_url_never_reopens`, `test_revoking_one_link_preserves_other_links_and_accept_sets_current_scope`. |
| Копии папок и материалов | `test_single_and_full_folder_import_keep_structure_and_recipient_changes`, `test_folder_import_does_not_create_empty_folders_for_deduplicated_files`, `test_folder_import_validates_full_selection_before_copying`, `test_folder_import_storage_error_rolls_back_first_copy`. |
| Миграция | `test_folder_upgrade_preserves_old_untagged_and_tagged_materials`, прежняя миграция тегов и чистый запуск Docker. |

Backend и Search проверяются командами [из инструкции](MVP-verification.md#запуск). Chrome: в `frontend/` запустите `npm test` для контрактных сценариев и `TEST_URL=http://127.0.0.1:15227 npm run test:api` для реального тестового Compose-проекта. Помимо браузера, API-сценарий из начала документа воспроизводится командой:

```sh
TEST_URL=http://127.0.0.1:15227 python deploy/smart_folders_acceptance.py
```

Сценарий принимает только loopback URL и создаёт временные тестовые аккаунты. На рабочую базу тесты не направляйте.
