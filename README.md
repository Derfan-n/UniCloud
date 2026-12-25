<h1 align="center"><img src="frontend/public/mark.svg" width="36" alt=""> UniCloud</h1>

<p align="center">
  Учебная библиотека с поиском по содержимому лекций, конспектов и фотографий.<br>
  Находите нужную страницу, собирайте материалы к защите и делитесь папками с группой.
</p>

<p align="center">
  <a href="#запуск">Запуск</a> ·
  <a href="MVP.md">Возможности</a> ·
  <a href="examples">Примеры файлов</a> ·
  <a href="#проверка">Проверка</a>
</p>

![Библиотека UniCloud с предметами, тегами и шестью учебными материалами](frontend/screenshots/unicloud.jpg)

**Команда** &nbsp; [@alevkovskiy](https://github.com/alevkovskiy) · [@Derfan-n](https://github.com/Derfan-n) · [@Laskan0](https://github.com/Laskan0) · [@l1xiw](https://github.com/l1xiw)

## Запуск

Нужны Docker с Compose v2 и интернет для первой сборки. На macOS и Linux в корне проекта выполните

```sh
sh start.sh
```

<details>
<summary>Windows · PowerShell</summary>

При первом запуске создайте в корне проекта файл `.env`. Впишите в него `POSTGRES_PASSWORD=` и длинный случайный пароль после знака равенства. Сохраните файл для следующих запусков.

```powershell
docker compose up -d --build --wait --wait-timeout 180
```

</details>

Откройте [UniCloud на этом компьютере](http://127.0.0.1:5180), создайте аккаунт и загрузите [пример лекции](examples/signals.pdf). После индексации найдите **«преобразование Фурье»**. Результат откроет вторую страницу PDF.

Чтобы подготовиться к защите, подключите **ChatGPT** в профиле. Отметьте материалы и нажмите «Подготовиться с помощником». [Какие данные получит ChatGPT?](MVP.md#цифровой-помощник)

<details>
<summary>Остановка, данные и настройки</summary>

- Остановить сервисы — `docker compose stop`. Запустить снова — `docker compose up -d --wait`.
- Базы и файлы хранятся в томах Docker. **Команда `docker compose down -v` удаляет их.** Сохраните созданный при первом запуске `.env`.
- Адрес `127.0.0.1` доступен только на этом компьютере. При смене порта обновите `POLKA_PORT` и `PUBLIC_BASE_URL` в [настройках](.env.example).

</details>

## Проверка

[Как запустить тесты](deploy/MVP-verification.md) · [Сценарий с папками](deploy/smart-folders.md) · [Интерфейс](frontend/README.md) · [Сервер](backend/README.md) · [Поиск](search/README.md)
