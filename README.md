# TikTok LIVE → Minecraft 1.20.4 «Застрой коробку 10×10×10»

Мост между эфиром TikTok LIVE и сервером Minecraft Java Edition **1.20.4 (PaperMC)** для стрим-игры
«Застрой коробку 10×10×10 и удержи её 15 секунд»: зрители подарками, лайками, подписками и сообщениями
ломают коробку (TNT, криперы, огненные шары, мобы), а стример строит её белой шерстью и должен удержать
целой 15 секунд.

```
TikTok LIVE ──(tiktok-live-connector)──► Node.js-мост ──(RCON :25575)──► PaperMC 1.20.4
                                            │
                                            ├── HTTP :3000 /admin    — панель управления
                                            ├── HTTP :3000 /overlay  — прозрачный оверлей для OBS
                                            └── WebSocket /ws        — живые обновления UI
```

---

## 1. Что умеет

| Событие TikTok | Что происходит в Minecraft |
|---|---|
| Подарок за 1 монету (Rose и т.п.) | 1 TNT в коробке |
| Подарок за 2–4 монеты | 2 TNT |
| Подарок за 5–30 монет | 5 TNT + 1 крипер |
| Подарок за 31–99 монет | 12 TNT + 2 крипера + 1 огненный шар |
| Подарок за 100+ монет | 20 TNT волнами + 3 крипера + 2 огненных шара + рёв дракона |
| **Любой подарок** (даже за 1 монету) | большой `/title` + `/subtitle` с ником дарителя, названием подарка, количеством и сводкой TNT |
| Каждые 100 лайков | 1 TNT |
| Подписка (follow) | зомби с ником подписчика внутри коробки |
| Репост (share) | 1 TNT |
| Чат: `!tnt` или `!boom` | 1 TNT (кулдаун 15 секунд на зрителя) |

Пороги подарков, количество TNT/криперов/огненных шаров и флаг «ТИТР» настраиваются в админ-панели
(раздел «Подарки») или напрямую в `config.json` (`gifts`).

TNT и криперы спавнятся в 2–3 блоках вокруг стримера (не ниже чем на 1 блок под ним и строго в пределах
коробки), огненные шары и мобы — в случайной точке коробки.

### Правила раунда

1. **Строительство.** Внутри коробки 10×10×10 (1000 блоков) считается воздух каждые 0,5 секунды.
   Пока есть воздух — в оверлее и в админке растёт шкала `ЗАСТРОЕНО: 840 / 1000 (84%)`.
2. **Коробка застроена (100%).** Запускается таймер удержания **15.0 сек**: звук колокола, сообщение в чат,
   в оверлее — большие цифры обратного отсчёта. В игре каждую секунду идёт цепочка `15 → 14 → … → 0`:
   крупный `/title` с числом, `/subtitle` («УДЕРЖИ КОРОБКУ!», с 5 сек — красный «ДЕРЖИ КОРОБКУ!»),
   `/actionbar` и тикающий звук `block.note_block.hat` (`playsound ... master @a ~ ~ ~ 1 1`).
3. **Сломан блок во время удержания.** Таймер мгновенно сбрасывается (все таймеры цепочки очищаются),
   в игре вспыхивает красный `/title` `§cСЛОМАНО!` и `actionbar`, на оверлее — красная вспышка `СЛОМАНО!`
   и мгновенная замена таймера на прогресс `X / 1000`. Как только коробка снова целая — отсчёт
   начинается заново с 15.0.
4. **15 секунд целой коробки.** Победа стримера: `+1` к счётчику побед, салют из фейерверков, победный звук,
   `title` «ПОБЕДА СТРИМЕРА!». Через 4 секунды коробка автоматически очищается, стримеру выдаются блоки
   на новый раунд, счётчик раундов увеличивается.
5. **Внешняя оболочка — коробка без крышки.** Каркас из обычного стекла (`minecraft:glass`): дно
   `0 70 0 .. 11 70 11` и 4 стены `0/11 71 .. 80` и `1..10 71 .. 80 0/11`; верхний слой на **Y=81 открыт** —
   `fill 0 81 0 11 81 11 minecraft:air` (крыши нет). Стекло каркаса **не разрушается взрывами**, а игроки
   **не получают урона и отбрасывания (knockback)** от взрывов: микро-плагин Paper `GlassShellGuard` вырезает
   `GLASS` из `EntityExplodeEvent`/`BlockExplodeEvent`, отменяет `EntityDamageEvent` с причиной
   `BLOCK_EXPLOSION`/`ENTITY_EXPLOSION` для игроков и на следующий тик возвращает игрокам позицию/скорость,
   если взрыв успел сдвинуть их. TNT, криперы и огненные шары не могут пробить стены и не ломают
   ландшафт вокруг, но внутри коробки шерсть и мобы взрываются как обычно. Плюс мост каждые 0,5 сек
   (в цикле опроса) заново заливает дно и стены стеклом и очищает верх в воздух — это чинит каркас,
   если блок убрали не взрывом. Внутренний объём — `1 71 1 .. 10 80 10` (10×10×10 = 1000 блоков).
6. **Авто-застройка в творческом полёте** (тумблер в админке). Перед отправкой команды мост переводит
   стримера в креатив (`/gamemode creative <ник>`), а клиентский Fabric-мод `TikTokBoxAutobuild` получает
   команду через файл `%APPDATA%\.minecraft\tiktokbox_autobuild.cmd` и строит коробку сам, без Baritone:
   включает полёт, плавно облетает коробку и ставит белую шерсть на верхние грани блоков снизу вверх
   (1–2 тика на установку, короткие паузы-осмотры каждые 6–8 с, плавная камера 8–12°/тик с микро-дрожанием
   ±0.4°, без телепортов). Полёт ограничен внутренним объёмом (`1..10, 71..81.45, 1..10`). Выбитые взрывами
   блоки становятся новым нижним слоем и достраиваются первыми. На «СЛОМАНО!»/победе/очистке мост шлёт
   `CANCEL`, и стройка начинается заново. Статус мода (`building` / `done` / `error`) виден в админке.

---

## 2. Требования

- Windows 10/11 x64, 8 ГБ ОЗУ и больше.
- **Java 21** (подойдёт и 17) — например, Eclipse Adoptium Temurin 21: <https://adoptium.net/temurin/releases/>
  PaperMC 1.20.4 отлично работает на Java 21. `run.bat` сам ищет `java.exe` в `PATH`, `JAVA_HOME` и
  стандартных папках установки (`Eclipse Adoptium`, `Java`, `Microsoft`, `BellSoft`, `Zulu`), поэтому
  добавлять Java в `PATH` вручную не обязательно.
- **Node.js 22.12 или новее**: <https://nodejs.org/> (нужен для `rcon-client@5`).
- Клиент Minecraft Java Edition 1.20.4 (подойдёт TLauncher — сервер работает в `online-mode=false`).
  Для авто-застройки нужен **Fabric Loader 0.17.x для 1.20.4**, `fabric-api 0.97.3+1.20.4`,
  `baritone-unoptimized-fabric-1.10.4.jar` (зависимость мода) и `TikTokBoxAutobuild.jar` в папке `mods` (см. раздел 9).
  Без мода мост работает как обычно, только строит стример сам.
- Аккаунт TikTok, который ведёт эфир (мост подключается к **@username**, который сейчас в LIVE).

---

## 3. Структура проекта

```
tiktok-minecraft-bridge/
├── package.json          — зависимости и скрипты (ESM, Node ≥ 22.12)
├── tsconfig.json         — строгая компиляция TypeScript (NodeNext → dist/)
├── config.json           — все настройки моста (RCON, коробка, подарки, события)
├── start.bat             — запуск моста в один клик (проверка Node, npm install, сборка, RCON)
├── src/
│   └── index.ts          — весь бэкенд: RCON, игровая логика, TikTok, HTTP API, WebSocket
├── public/
│   ├── admin.html        — админ-панель http://localhost:3000/admin
│   └── overlay.html      — оверлей для OBS http://localhost:3000/overlay
├── server/               — копии файлов сервера для истории версий
│   ├── eula.txt
│   ├── server.properties
│   └── run.bat
├── plugin/
│   └── glass-shell-guard/ — микро-плагин Paper: стекло каркаса не ломается взрывами
│       ├── build.ps1      — сборка против paper-api 1.20.4 и копирование в D:\MC_TikTok_Server\plugins
│       ├── plugin.yml
│       ├── GlassShellGuard.jar
│       └── src/tiktokbox/glassshellguard/GlassShellGuard.java
├── clientmod/            — клиентский Fabric-мод TikTokBoxAutobuild (мост → творческий полёт, своя установка блоков)
│   ├── fabric.mod.json
│   ├── build.ps1         — компиляция против stub-классов + Baritone + Fabric API, установка в %APPDATA%\.minecraft\mods
│   ├── src/tiktokbox/autobuild/AutoBuildMod.java, AutoBuild.java
│   └── stubs/            — compile-only заглушки классов Minecraft (в jar не попадают)
├── tools/
│   ├── version.ps1       — локальное версионирование (snapshot/list/restore/backup/status)
│   └── hooks/post-commit — авто-тег на каждый коммит
├── README.md
└── dist/                 — JS-сборка (создаётся `npm run build`, в git не хранится)
```

Рабочая папка сервера Minecraft — **`D:\MC_TikTok_Server`** (paper.jar, миры, `run.bat`, `server.properties`).
Мост работает из папки `tiktok-minecraft-bridge` и общается с сервером только по RCON (`127.0.0.1:25575`).

---

## 4. Установка сервера Minecraft (один раз)

1. Папка `D:\MC_TikTok_Server` уже подготовлена:
   - `paper.jar` — PaperMC 1.20.4 (git-Paper-499);
   - `eula.txt` — `eula=true`;
   - `server.properties` — `online-mode=false`, `enable-rcon=true`, `rcon.ip=127.0.0.1`, `rcon.port=25575`,
     `rcon.password=12345`, `server-port=25565`, `allow-flight=true`, `pvp=false`, `spawn-protection=0`;
   - `run.bat` — запускает сервер с `-Xms2G -Xmx2G` (рассчитано на 8 ГБ ОЗУ).
2. Если папки ещё нет — создайте `D:\MC_TikTok_Server`, скопируйте туда `paper-1.20.4-*.jar` под именем
   `paper.jar`, положите файлы из `server/` этого репозитория (`eula.txt`, `server.properties`, `run.bat`),
   а также плагин `plugin/glass-shell-guard/GlassShellGuard.jar` в `D:\MC_TikTok_Server\plugins\`.
   Пересобрать плагин после правок: `powershell -ExecutionPolicy Bypass -File plugin\glass-shell-guard\build.ps1`
   (нужен JDK 17/21 и один запуск сервера, чтобы появились `libraries\...\paper-api-1.20.4-R0.1-SNAPSHOT.jar`).
3. Запустите **`D:\MC_TikTok_Server\run.bat`** и дождитесь в консоли строк:
   ```
   RCON running on 127.0.0.1:25575
   Done (...)! For help, type "help"
   ```
   Первый запуск занимает 30–90 секунд (генерация мира и загрузка библиотек).
4. Зайдите в игру: адрес `localhost` (или IP компьютера), порт `25565`, версия **1.20.4**, ник — тот, что
   указан в `config.json` → `streamerNick`.

> **TLauncher (нелицензионный клиент).** Сервер уже настроен под него: `online-mode=false` — вход без
> проверки аккаунта Mojang, `enforce-secure-profile=false` — TLauncher 1.20.4 не отключается от сервера
> из-за отсутствия подписи профиля, `white-list=false`, `prevent-proxy-connections=false`. В TLauncher
> выберите версию **1.20.4 с Fabric** (для авто-застройки; без неё — обычный vanilla-клиент 1.20.4), подключение по адресу
> `localhost:25565`. Ник в TLauncher — это и есть `streamerNick` в `config.json`. Скины TLauncher видит
> только для игроков своего аккаунта TLauncher; на офлайн-сервере остальные видят стандартные скины —
> на игру это не влияет. Аккаунт TikTok к Minecraft-нику отношения не имеет.

> Почему в `server.properties` два ключа RCON? Paper читает адрес привязки из **`rcon.ip`**, а в задании
> фигурировал `rcon.host`. Оставлены оба со значением `127.0.0.1` — Paper использует `rcon.ip`, лишний ключ
> ничему не мешает. Пароль RCON — `12345`, порт `25575`, порт моста — `3000`.

> Геймрулы при каждом подключении моста по RCON: `doTileDrops false`, `doMobLoot false`, `mobGriefing true`.
> В Java Edition нет геймрула `tntExplodes` (он есть только в Bedrock) — TNT в Java взрывается всегда и
> ломает блоки благодаря `mobGriefing true`. `doTileDrops false` убирает выпадающие предметы (меньше лагов),
> `doMobLoot false` — лут с мобов.

---

## 5. Настройка моста (`config.json`)

```jsonc
{
  "rcon": { "host": "127.0.0.1", "port": 25575, "password": "12345" },
  "http": { "host": "0.0.0.0", "port": 3000 },          // 0.0.0.0 — чтобы OBS/телефон в той же сети видели /overlay
  "box": {
    "minX": 1, "minY": 71, "minZ": 1,                    // внутренний объём коробки 10×10×10
    "maxX": 10, "maxY": 80, "maxZ": 10,
    "shellBlock": "minecraft:glass"                      // материал дна и стен каркаса (верх Y=81 открыт, воздух)
  },
  "holdSeconds": 15,                                     // сколько секунд нужно удержать коробку
  "pollIntervalMs": 500,                                 // частота подсчёта воздуха через RCON
  "winPauseSeconds": 4,                                  // пауза после победы перед автоочисткой
  "streamerNick": "ВПИШИ_СВОЙ_НИК",                      // ОБЯЗАТЕЛЬНО замените на ник стримера в Minecraft
  "buildBlock": "minecraft:white_wool",                  // чем стример застраивает коробку
  "blocksPerRound": 1024,                                // сколько блоков выдаётся стримеру
  "autoClearOnWin": true,                                // автоочистка коробки после победы
  "giveBlocksOnStart": true,                             // выдать блоки при подключении RCON
  "giveBlocksOnReset": true,                             // выдать блоки после победы/очистки
  "spawn": {
    "tntPerSecond": 4,                                   // скорость постановки TNT в очередь (волны)
    "waveDelayMs": 350,                                  // пауза между волнами
    "tntFuseTicks": 40,                                  // фитиль TNT в тиках (20 тиков = 1 сек)
    "creeperFuseTicks": 30,                              // подрыв крипера
    "creeperExplosionRadius": 3                          // радиус взрыва крипера
  },
  "like": {
    "perLikes": 100,                                     // каждые N лайков — награда
    "action": "alternate",                               // "alternate" | "tnt" | "effect"
    "effectSeconds": 5,
    "effects": ["minecraft:mining_fatigue", "minecraft:slowness"]
  },
  "follow": { "action": "mob", "mob": "minecraft:zombie", "tnt": 1 },  // "mob" — моб с ником, "tnt" — 1 TNT
  "share":  { "action": "tnt", "tnt": 1 },
  "chat":   { "triggers": ["!tnt", "!boom"], "cooldownSeconds": 15, "tnt": 1 },
  "gifts": [ ... ],                                      // пороги подарков, см. ниже
  "tiktok": { "reconnectMinMs": 3000, "reconnectMaxMs": 30000 }
}
```

### Подарки (`gifts`)

Каждый уровень — диапазон стоимости подарка в монетах (алмазах TikTok): `minCoins..maxCoins`, `maxCoins: null`
означает «и больше». Поля: `tnt`, `creepers`, `fireballs`, `title` (показывать ли `/title` с ником дарителя).
Стоимость подарка = цена за штуку × количество в комбо; комбо применяется один раз, когда зритель закончил
слать подарок. Уровни не должны пересекаться, первый обязан начинаться с 1 монеты, последний может быть без
верхней границы. Удобнее всего править в админ-панели — изменения сразу сохраняются в `config.json`.

---

## 6. Запуск

### Порядок

1. `D:\MC_TikTok_Server\run.bat` — сервер Minecraft (окно не закрывать).
2. `tiktok-minecraft-bridge\start.bat` — мост.
3. Открыть `http://localhost:3000/admin`, ввести `@username` стрима TikTok и нажать **«Подключить»**.
4. В OBS добавить **Browser Source**: `http://localhost:3000/overlay`, ширина `1080`, высота `1920`
   (вертикальный формат 9:16; страница сама масштабируется под любой размер источника), фон прозрачный,
   «Shutdown source when not visible» можно включить.
5. Для авто-застройки: в админке включить тумблер **«Авто-застройка (полёт в креативе)»** при запущенном
   клиенте Minecraft с модами (см. раздел 9).

### Что делает `start.bat`

- проверяет наличие Node.js и версию ≥ 22.12;
- при первом запуске выполняет `npm install`;
- собирает TypeScript (`npm run build` → `dist/index.js`);
- проверяет доступность RCON `127.0.0.1:25575` (если сервер ещё не запущен — предупреждает, но не падает:
  мост сам переподключится, когда Paper поднимется);
- запускает `node dist\index.js`.

Ручной запуск без `start.bat`:

```bat
cd /d "C:\Users\who\Desktop\New folder\tiktok-minecraft-bridge"
npm install
npm run build
npm start
```

Мост можно запускать до сервера Minecraft: он держит RCON в режиме переподключения и применит геймрулы
и выдаст стартовый набор блоков, как только сервер станет доступен.

---

## 7. Админ-панель `http://localhost:3000/admin`

- **Подключение TikTok:** поле `@username` (можно вставить ссылку `https://www.tiktok.com/@nick`), кнопки
  «Подключить» / «Отключить», статус (`connected` / `connecting` / `reconnecting` / `disconnected`), число
  зрителей, текст последней ошибки. При обрыве связи мост сам переподключается с нарастающей паузой
  (3 → 6 → 12 → 24 → 30 сек). Если стрим закончился (`streamEnd`) — переподключение не выполняется.
- **Состояние раунда:** фаза (`building` — стройка, `holding` — идёт отсчёт, `winning` — победа, пауза перед
  очисткой), шкала `ЗАСТРОЕНО`, таймер удержания, счётчик побед, номер раунда, очередь спавна.
- **Кнопки:**
  - «Построить каркас коробки» — заливает дно и 4 стены каркаса 12×12×12 стеклом `minecraft:glass` и
    очищает верхний слой Y=81 в воздух (коробка без крышки; внутренность не трогает; при каждом опросе
    мост дополнительно восстанавливает каркас и открытый верх);
  - «Очистить коробку» — заполняет внутренний объём воздухом, убивает мобов/TNT внутри, сбрасывает таймер,
    начинает новый раунд;
  - «Заполнить коробку (тест 15 сек)» — мгновенно заполняет коробку белой шерстью и запускает настоящий
    отсчёт 15 секунд (удобно проверить победу, салют и автоочистку без стройки);
  - «Выдать блоки стримеру» — `give <ник> <блок> <blocksPerRound>`;
  - «Тест 1 TNT» / «Тест 20 TNT» — спавн TNT в коробке (20 TNT идут волнами по 4 в секунду).
- **Авто-застройка (полёт в креативе):** тумблер «Авто-застройка (полёт в креативе)» (сохраняется в `config.json`
  → `autobuild.enabled`, `/api/autobuild`), статус (`off` / `waiting_phase` / `idle` / `starting` /
  `waiting_client` / `building` / `pillar` / `done` / `error`), состояние мода, его «воздух», позиция и свежесть
  статуса. Если клиент Minecraft не запущен или мод не загружен — статус `waiting_client`, ошибок нет.
- **Подарки:** таблица уровней (мин/макс монет, TNT, криперы, огненные шары, титр) с кнопками
  «Добавить уровень», «Удалить», «Сохранить». После сохранения новые подарки действуют сразу.
- **Журнал:** последние события (стройка, удержание, слом, победа, подключения, команды).

## 8. Оверлей `http://localhost:3000/overlay` (OBS Browser Source)

- формат **9:16, 1080×1920** (сцена фиксированного размера, масштабируется под окно/OBS-источник);
- полностью прозрачный фон (альфа-канал, никаких рамок на весь экран);
- сверху по центру — крупный блок раунда: в стройке заголовок «Застрой коробку 10×10×10», большая надпись
  `X / 1000` и шкала `ЗАСТРОЕНО: … (…%)`; при 100% шкала сменяется огромным таймером `15.0 → 0.0`
  (синхронизация через `serverNow`/`holdEndsAt`, с 5 секунд цифры краснеют);
- при сломе блока во время удержания таймер **мгновенно исчезает** и заменяется прогрессом `X / 1000`,
  плюс красная вспышка `СЛОМАНО!`; при победе — вспышка `ПОБЕДА СТРИМЕРА!`;
- счётчик побед стримера (🏆 сверху слева) и шкала лайков (`N / 100 → действие`);
- ниже крупные карточки дарителей (до 4 одновременно): круглый аватар, плашка типа события, большой ник
  и строка «подарок ×N (монеты) → TNT/криперы/…»; новые карточки появляются сверху и исчезают сами.

---

## 9. Как это устроено внутри (`src/index.ts`)

| Класс | Назначение |
|---|---|
| `Logger` | консоль + рассылка строк в WebSocket (`type: "log"`) |
| `RconService` | обёртка над `rcon-client`: подключение, переподключение, `send()`; колбэк `onConnect` применяет геймрулы |
| `SpawnQueue` | очередь спавна: TNT/криперы/огненные шары/мобы, волны с ограничением `tntPerSecond` и паузой `waveDelayMs`; при очистке коробки очередь сбрасывается |
| `GameEngine` | конечный автомат раунда (`building → holding → winning → building`), подсчёт воздуха, таймер удержания, команды стройки/очистки/выдачи блоков |
| `TikTokService` | обёртка над `tiktok-live-connector`: подключение, реконнект, нормализация событий (gift/like/follow/share/chat) |
| `Bridge` | связывает TikTok-события с игрой: подарки → тиры, лайки → TNT/эффекты, чат → `!tnt`/`!boom`, уведомления и состояние |
| `WsHub` | WebSocket `/ws`: состояние (`state`), уведомления (`notification`), слом (`broken`), победа (`win`), лог (`log`) |
| `setup_http` | статика `public/`, `GET /api/state`, `GET /api/config`, `POST /api/autobuild`, `POST /api/tiktok/connect|disconnect`, `POST /api/gifts`, `POST /api/action/:action` |

### Авто-застройка в творческом полёте (`clientmod/` + `/gamemode creative`)

Мост не умеет двигать игрока (только RCON), поэтому стройку ведёт клиентский мод Fabric, а мост им управляет:

1. В `config.json` → `autobuild`: `enabled`, `cmdFile` (`%APPDATA%\.minecraft\tiktokbox_autobuild.cmd`),
   `statusFile` (`%APPDATA%\.minecraft\tiktokbox_autobuild.status`), `teleportStreamer` (по умолчанию `true` —
   в фазе стройки при пустой коробке мост телепортирует стримера на дно `tp <ник> <центр> <minY> <центр> 0 0`),
   `retrySeconds` (10), `statusFreshSeconds` (15).
2. Когда тумблер включён и фаза `building`, мост сначала переводит стримера в креатив
   (`gamemode creative <ник>`), затем пишет команду
   `BUILD <token> <blockId> <minX> <minY> <minZ> <maxX> <maxY> <maxZ>` (атомарно, через `.tmp` + rename).
   Нет свежего ответа с тем же `token` за `retrySeconds` — команда повторяется (тоже после `gamemode creative`).
3. Мод (`TikTokBoxAutobuild`) на `END_CLIENT_TICK` читает `cmdFile`, сканирует коробку и находит самый нижний
   слой с воздухом (выбитые взрывами блоки становятся новым нижним слоем и достраиваются первыми). Включает
   `abilities.flying/mayfly`, выбирает белая шерсть в хотбаре (по `getDescriptionId()` вида
   `block.minecraft.white_wool`/`item.minecraft.white_wool`) и облетает слой «змейкой» по рядам.
4. Полёт — собственная интеграция скорости с ограничением ускорения/торможения (без телепортов и телепортации
   позиции): точка висения идёт на 1.3 блока позади текущей цели и 0.5 вбок, высота `слой + 1.55` (не выше
   `maxY + 1.45`), границы `minX+0.35..maxX+0.65`, `minZ+0.35..maxZ+0.65`; мягкое покачивание ±0.14/±0.03.
5. Установка — прямым вызовом `useItemOn` (`class_636.method_2896`) по верхней грани блока под целевой клеткой,
   с кулдауном 1–2 тика и подтверждением 3 тика, чтобы не ставить в одну клетку дважды. Камера — S-образный
   разгон/торможение с потолком 8–12°/тик, низкочастотным микро-дрожанием ±0.4° и фиксацией взгляда на цели;
   клик идёт только когда прицел в пределах 6° по yaw/pitch. Каждые 6–8 секунд — короткий обзорный взгляд
   2–4 тика (клики на паузе, движение продолжается).
6. Мод пишет статус `state=...;phase=...;token=...;air=...;total=...;msg=...;x=..;y=..;z=..;ts=...`
   каждые 10 тиков. На «СЛОМАНО!», победе, очистке, смене фазы и выключении тумблера мост пишет
   `CANCEL <token|all>` — мод отменяет полёт, гасит `flying/mayfly` и останавливает ввод.
7. Сборка и установка мода (нужны JDK 17/21, распакованный `fabric-api`, `fabric-loader` в библиотеках лаунчера и
   `baritone-unoptimized-fabric-1.10.4.jar`):
   ```powershell
   powershell -ExecutionPolicy Bypass -File clientmod\build.ps1
   ```
   Скрипт собирает `clientmod\build\TikTokBoxAutobuild.jar` и копирует его вместе с Baritone в
   `%APPDATA%\.minecraft\mods` (`-NoInstall` — только собрать). После установки перезапустите Minecraft.
8. Проверка: в логе клиента/чате нет ошибок загрузки `tiktokbox_autobuild`, в админке статус переходит в
   `Строит (полёт)`, в игре растёт `ЗАСТРОЕНО`.

### Подсчёт заполненности без модов

В Paper 1.20.4 нет команды «посчитать блоки», поэтому используется трюк с техническим буфером:

1. В той же колонке X/Z на высоте `maxY + 100` (`y = 180..189`) находится буфер из камня.
2. `scoreboard players set #air tt_air -1` — сентинел «команда не сработала».
3. `fill 1 180 1 10 189 10 minecraft:stone` — буфер снова полностью каменный.
4. `execute store result score #air tt_air run clone 1 71 1 10 80 10 1 180 1 filtered minecraft:air force` —
   копирует **только воздух** из коробки в буфер; результат `clone` — число скопированных блоков, оно
   пишется в `#air`.
5. `scoreboard players get #air tt_air` → `#air has 1000 [tt_air]` — столько воздуха внутри (1000 = пусто,
   0 = коробка целая). Если счёт остался `-1` — команда не выполнилась, значение пропускается.

Счётчик `#air` живёт в objective `tt_air` (создаётся при подключении RCON). Полный цикл занимает 4 RCON-команды
каждые 0,5 сек. Буфер находится внутри загруженных чанков (над коробкой), его не видно и он не мешает игре.

### Стеклянный каркас без крышки и плагин `GlassShellGuard`

- Каркас — дно и 4 стены из `minecraft:glass`: низ `0 70 0 .. 11 70 11`, стены `0 71 0 .. 0 80 11`,
  `11 71 0 .. 11 80 11`, `1 71 0 .. 10 80 0`, `1 71 11 .. 10 80 11`. Верхний слой **Y=81 открыт**:
  `fill 0 81 0 11 81 11 minecraft:air` (крыши нет, коробка строго без крыши).
- `GlassShellGuard` (Paper 1.20.4, `api-version: '1.20'`) слушает `EntityExplodeEvent` (TNT, криперы, огненные
  шары, кровати и т.п.) и `BlockExplodeEvent` (взрывы блоков) с приоритетом `HIGHEST` и удаляет из
  `event.blockList()` все блоки `Material.GLASS`. Шерсть, TNT и мобы внутри коробки взрываются как обычно.
- Тот же плагин делает игроков иммунными к взрывам: `EntityDamageEvent` (`HIGHEST`, `ignoreCancelled=true`)
  отменяется для `Player` с причиной `BLOCK_EXPLOSION`/`ENTITY_EXPLOSION`, а `guardPlayers(center)` в радиусе
  16 блоков запоминает позицию/скорость игроков и на следующем тике возвращает их, если взрыв сдвинул их
  больше чем на `0.3` блока (отбрасывание/knockback и урон по игроку не проходят; обычные удары мобов — проходят).
- Второй эшелон — в `GameEngine.poll_once()` перед подсчётом воздуха вызывается `restore_shell()`: те же
  6 `fill`-команд, что и в `build_shell()` (стекло по дну/стенам + `minecraft:air` по верху Y=81). На целом
  каркасе они возвращают `No blocks were filled` (это не ошибка). Так каркас чинится, даже если стекло
  сломали не взрывом (игрок, `setblock`, `/fill`), а верх остаётся открытым.
- Сборка плагина: `powershell -ExecutionPolicy Bypass -File plugin\glass-shell-guard\build.ps1`
  (класс компилируется `--release 17` против `paper-api-1.20.4-R0.1-SNAPSHOT.jar` и его зависимостей из
  `D:\MC_TikTok_Server\libraries`, готовый `GlassShellGuard.jar` копируется в `D:\MC_TikTok_Server\plugins`).
- Проверка в логе сервера после перезапуска: `[GlassShellGuard] GlassShellGuard enabled: glass is immune to explosions; players take no explosion damage or knockback`.

### Команды 1.20.4, которые использует мост

- каркас (дно, верх-воздух, 4 стены): `fill 0 70 0 11 70 11 minecraft:glass`, `fill 0 81 0 11 81 11 minecraft:air`,
  `fill 0 71 0 0 80 11 minecraft:glass`, `fill 11 71 0 11 80 11 minecraft:glass`,
  `fill 1 71 0 10 80 0 minecraft:glass`, `fill 1 71 11 10 80 11 minecraft:glass`
  (внутренность при очистке: `fill 1 71 1 10 80 10 minecraft:air`);
- заливка: `fill 1 71 1 10 80 10 minecraft:white_wool`;
- TNT: `summon minecraft:tnt <x> <y> <z> {Fuse:40}` (в 1.20.4 горение — поле `Fuse`);
- крипер: `summon minecraft:creeper <x> <y> <z> {ignited:1b,Fuse:30s,ExplosionRadius:3b}`;
- огненный шар: `summon minecraft:fireball ... {ExplosionPower:1b,Motion:[...]}`;
- моб с ником: `summon minecraft:zombie ... {CustomName:'{"text":"..."}',CustomNameVisible:1b,PersistenceRequired:1b}`;
- фейерверк: `summon minecraft:firework_rocket ... {LifeTime:40,Fireworks:{Flight:1b,Explosions:[...]}}`;
- `title @a times <in> <stay> <out>`, `title @a title|subtitle|actionbar <JSON>` (крупный таймер 15→0,
  красный `§cСЛОМАНО!`, `ПОБЕДА СТРИМЕРА!`, каждый подарок), `tellraw @a <JSON>` (JSON-текст, без компонентов 1.21+);
- звуки: `playsound minecraft:block.note_block.bell|block.note_block.hat|block.note_block.pling|entity.item.break|entity.player.levelup|entity.firework_rocket.launch|entity.ender_dragon.growl master @a ~ ~ ~ <volume> <pitch>` (тик таймера — `block.note_block.hat ... 1 1`);
- эффекты: `effect give <ник> minecraft:mining_fatigue|slowness 5 0 true`.

### HTTP API (для отладки)

| Метод | Путь | Тело | Действие |
|---|---|---|---|
| GET | `/api/state` | — | полное состояние моста |
| GET | `/api/config` | — | подарки, лайки, коробка, ник, блок |
| POST | `/api/tiktok/connect` | `{"username":"@nick"}` | подключиться к LIVE |
| POST | `/api/tiktok/disconnect` | `{}` | отключиться |
| POST | `/api/gifts` | `{"gifts":[...]}` | сохранить уровни подарков |
| POST | `/api/autobuild` | `{"enabled":true}` | включить/выключить авто-стройку (творческий полёт) |
| POST | `/api/action/build-shell` | `{}` | построить каркас 12×12×12 |
| POST | `/api/action/clear-box` | `{}` | очистить коробку и начать новый раунд |
| POST | `/api/action/fill-test` | `{}` | заполнить коробку и запустить тест 15 сек |
| POST | `/api/action/give-blocks` | `{}` | выдать блоки стримеру |
| POST | `/api/action/test-tnt-1` | `{}` | 1 TNT |
| POST | `/api/action/test-tnt-20` | `{}` | 20 TNT волнами |

Переменная окружения `TIKTOK_USERNAME` (например `set TIKTOK_USERNAME=@nick`) автоматически подключает
нужный LIVE при старте моста. Если TikTok отдаёт «Failed to retrieve Room ID» — проверьте, что эфир
действительно идёт и аккаунт не сменил имя; библиотека `tiktok-live-connector` иногда требует
актуальную версию (обновление: `npm install tiktok-live-connector@latest`).

---

## 10. Частые проблемы

| Симптом | Причина и решение |
|---|---|
| `[ОШИБКА] Java 17 или 21 не найдена` | Установите Temurin 21 (<https://adoptium.net/temurin/releases/>) или задайте `JAVA_HOME`. `run.bat` ищет Java 21/17 в стандартных папках. |
| `[ОШИБКА] Node.js не найден в PATH` | Установите Node.js 22.12+ с <https://nodejs.org/> и перезапустите `start.bat`. |
| В логе моста `RCON connected` не появляется | Сервер ещё грузится или упал. Проверьте окно `run.bat`: должны быть строки `RCON running on 127.0.0.1:25575`. Пароль/порт в `config.json` и `server.properties` должны совпадать (`12345` / `25575`). |
| В `config.json` `streamerNick` = `ВПИШИ_СВОЙ_НИК` | Мост предупреждает `streamerNick is not configured` и не выдаёт блоки/эффекты. Впишите свой ник Minecraft (как в игре, с учётом регистра). |
| Стример заходит, но блоки не выдаются | Ник в `config.json` не совпадает с игровым (регистр важен) или игрок ещё не на сервере — мост повторяет попытку каждые 5 секунд и выдаст набор, как только игрок появится. |
| Коробка не строится / команды RCON с ошибкой | Убедитесь, что в `server.properties` `enable-rcon=true` и сервер перезапущен после правок. |
| TNT не ломает коробку | Проверьте `mobGriefing true` (мост выставляет его сам при подключении) и что TNT действительно спавнится внутри коробки (в консоли `Summoned new Primed TNT`). |
| В логе сервера нет `[GlassShellGuard]` | Плагин не скопирован или не загрузился: скопируйте `plugin/glass-shell-guard/GlassShellGuard.jar` в `D:\MC_TikTok_Server\plugins\` и перезапустите сервер (или выполните `build.ps1`). Без плагина каркас из стекла будет пробиваться взрывами до следующего опроса, но мост всё равно восстановит грани через ≤ 0,5 сек. |
| Стекло каркаса всё же разбито взрывом | Плагин не загружен (см. строку выше). Проверьте `plugins\GlassShellGuard.jar` и строку `Enabling GlassShellGuard` в логе; мост дополнительно восстанавливает дно и стены каждый опрос. |
| Сверху появилась крышка / верх закрыт | Крыши быть не должно: `shell_commands()` очищает слой Y=81 в `minecraft:air` при каждой сборке каркаса и каждом опросе. Если сверху что-то стоит — это не каркас; проверьте, что запущена актуальная сборка (`npm run build`). |
| Оверлей не обновляется | Откройте `http://localhost:3000/overlay` в браузере: должен идти WebSocket `/ws`. В OBS обновите Browser Source (правый клик → Refresh). |
| `TikTok connect failed: Failed to retrieve Room ID...` | Эфир не запущен, неверный `@username` или TikTok временно блокирует запросы. Запустите LIVE, проверьте ник, нажмите «Подключить» ещё раз. |
| После победы коробка не очистилась | `autoClearOnWin` должен быть `true`; в логе будет `Box cleared automatically; round N is ready`. |
| Порт 3000 занят | Закройте другой процесс или измените `http.port` в `config.json` (и адреса в OBS/браузере). |

---

## 11. Безопасность и ограничения

- RCON слушает только `127.0.0.1`; порт 25575 и пароль `12345` не выставляйте наружу. При желании смените
  пароль одновременно в `server.properties` (`rcon.password`) и `config.json` (`rcon.password`).
- HTTP-сервер моста (`0.0.0.0:3000`) без пароля — он нужен для админки и оверлея в локальной сети/OBS.
  Не пробрасывайте порт 3000 на роутере в интернет.
- Сервер Minecraft в `online-mode=false` (для TLauncher/пиратских клиентов): любой, кто знает IP:25565,
  может зайти под любым ником. Для домашнего стрима это нормально; если нужна защита — включите
  `online-mode=true` и `white-list=true` (тогда TLauncher не подойдёт).
- 20 TNT и огненные шары могут подлагивать на слабом ПК: уменьшите `tntPerSecond`, число TNT в тирах
  или `view-distance` в `server.properties`.
- Все сообщения в игре и в UI — на русском; сообщения об ошибках в консоли — на английском.

---

## 12. Локальное версионирование (git, без удалённых репозиториев)

История хранится только на этом компьютере: каждый значимый этап — коммит + тег `vMAJOR.MINOR.PATCH`.

```powershell
# Сохранить новую версию (сам поднимет patch, если не указать -Bump)
powershell -ExecutionPolicy Bypass -File tools/version.ps1 snapshot -Message "feat(bridge): add something"

# Мажорный/минорный шаг
powershell -ExecutionPolicy Bypass -File tools/version.ps1 snapshot -Message "feat!: breaking change" -Bump major

# Список версий
powershell -ExecutionPolicy Bypass -File tools/version.ps1 list

# Вернуть файлы из версии (создаёт новые изменения — сохраните их новым snapshot)
powershell -ExecutionPolicy Bypass -File tools/version.ps1 restore -Tag v1.1.0

# Бэкап всех веток и тегов одним bundle-файлом в backups/
powershell -ExecutionPolicy Bypass -File tools/version.ps1 backup

# Статус и переустановка git-хука
powershell -ExecutionPolicy Bypass -File tools/version.ps1 status
powershell -ExecutionPolicy Bypass -File tools/version.ps1 install-hooks
```

Хук `tools/hooks/post-commit` автоматически ставит тег со следующим patch-номером на любой коммит,
сделанный без тега (например, через `git commit` вручную). `snapshot` сам управляет тегом и временно
отключает хук через переменную `VERSION_HOOK_SKIP=1`.
