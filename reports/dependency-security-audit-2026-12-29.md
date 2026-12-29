# Аудит безопасности зависимостей — 29.12.2026

Область: `sinedis-soft/greencard_agency`, основная ветка после PR №95, исходный коммит `8581767412b253571d3fe00cf754771af252358a`. Проверка выполнялась в отдельной рабочей копии Linux (Node.js 24.24.0, npm 11.21.3), без подключения к рабочему серверу, Bitrix24, SMTP или IndexNow.

## Результат аудита

| Проверка | До | После |
|---|---:|---:|
| Все зависимости (`npm audit`) | 18 | 0 |
| Только рабочие зависимости (`npm audit --omit=dev`) | 7 | 0 |
| Критические (все) | 2 | 0 |
| Высокие (все) | 11 | 0 |
| Средние (все) | 4 | 0 |
| Низкие (все) | 1 | 0 |

18 — количество групп уязвимых пакетов в отчёте npm, не число отдельных CVE. Исходный отчёт содержит 24 затронутых позиции дерева и 84 уникальные ссылки на рекомендации GitHub Security Advisories (часть записей повторяется для нескольких ветвей версий). Семь групп присутствуют в рабочем дереве, одиннадцать — только в зависимостях разработки/сборки. Принадлежность к рабочему дереву не означает, что каждая уязвимость достижима через публичный HTTP-интерфейс. Эксплуатация на живом сайте не проводилась.

## Все 18 групп

| Пакет | Серьёзность | Область | Версии до → после | Риск и применимость |
|---|---|---|---|---|
| `@babel/core` | Низкая | Разработка | 7.29.0 → 7.29.21 | Раскрытие локальных файлов при обработке исходных карт; цепочка сборки JavaScript, а не HTTP-обработчик. |
| `@humanfs/node` | Средняя | Разработка | 0.16.7 → 0.16.8 | Копирование файлов за пределами исходного каталога через символические ссылки; файловые операции ESLint. |
| `ajv` | Средняя | Разработка | 6.12.6 → 6.15.1 | Истощение процессора при проверке специально сформированных схем; в дереве инструментов проверки кода. |
| `baseline-browser-mapping` | Средняя | Рабочая | 2.9.19 → 2.11.46 | Аварийное завершение при неверных входных данных; сопоставление браузеров при сборке, входит в рабочее дерево. |
| `brace-expansion` | Высокая | Разработка | 1.1.12, 2.0.2 → 1.1.22, 5.1.6 | Истощение памяти/процессора и стека при расширении шаблонов; поиск файлов инструментами разработки. |
| `browserslist` | Высокая | Разработка | 4.28.1 → 4.30.0 | Исчерпание памяти и нарушения обработки статистики браузеров; цепочка сборки и проверки кода. |
| `cross-spawn` | Критическая | Разработка | 7.0.6 → 7.1.2 | Внедрение команд/аргументов при запуске процессов Windows; сервер Ubuntu не является указанной платформой, но зависимость исправлена для всех сред. |
| `flatted` | Высокая | Разработка | 3.3.3 → 3.6.1 | Истощение стека и изменение прототипов при разборе сериализованных данных; цепочка ESLint. |
| `js-yaml` | Высокая | Разработка | 4.1.1 → 4.3.3 | Истощение процессора при разборе YAML; цепочка инструментов разработки. |
| `minimatch` | Высокая | Разработка | 3.1.2, 9.0.5 → 11.0.30, 3.1.5 | Истощение ресурсов при сопоставлении файловых шаблонов; обновлены обе используемые ветви. |
| `nanoid` | Высокая | Рабочая | 3.3.11 → 3.3.20 | Истощение ресурсов и ошибки обработки размеров идентификаторов; рабочее дерево PostCSS. |
| `next` | Критическая | Рабочая | 16.1.6 → 16.5.3 | Нарушение доступности, конфиденциальности, контроля запросов и кеширования, а также выполнение кода в затронутых конфигурациях; прямой риск для публичного Next.js-сервера. Не утверждается, что все сценарии применимы к этому сайту. |
| `picomatch` | Высокая | Разработка | 2.3.1, 4.0.3 → 2.3.2, 4.0.7 | Ошибочное сопоставление шаблонов и истощение процессора; обе ветви инструментов разработки. |
| `postcss` | Высокая | Рабочая | 8.4.31 → 8.5.23 | Внедрение HTML при генерации CSS и раскрытие локальных файлов в обработке исходных карт; рабочее дерево Next.js. |
| `semver` | Средняя | Рабочая | 6.3.1, 7.7.4 → 6.3.2, 7.8.6 | Истощение процессора при обработке диапазонов версий; присутствует и в рабочих, и в разработческих зависимостях. |
| `sharp` | Высокая | Рабочая | 0.34.5 → 0.35.6 | Уязвимости библиотек обработки изображений; сайт использует next/image для карты страхового покрытия, поэтому проверена оптимизация фактического изображения. |
| `source-map-js` | Высокая | Рабочая | 1.2.1 → 1.3.0 | Истощение ресурсов при обработке исходных карт; рабочее дерево Next.js/PostCSS. |
| `zod` | Высокая | Разработка | 4.3.6 → 4.6.7 | Истощение памяти при проверке больших коллекций; инструменты разработки, не прикладная проверка заявок. |

## Способ исправления

- Next.js и согласованный `eslint-config-next`: 16.1.6 → 16.5.3 (без перехода на 17 и без `--force`). Next.js 16.5.3 требует Node.js >=20.9.0; новая версия Sharp также поддерживает этот минимум.
- Сохранены React и React DOM 19.2.3, TypeScript, прикладные модули, цены, формы, настройки интеграций, правила индексации и `deploy.sh`. Никаких исключений из аудита, подмены результатов, ручных изменений контрольных сумм или `overrides`.
- `package-lock.json` пересчитан npm с официального реестра, включая необходимые платформенные пакеты Next.js и Sharp, и исправлен командой `npm audit fix --package-lock-only --ignore-scripts --no-fund`. Затем выполнена чистая установка `npm ci --include=dev` и независимый повторный аудит всего дерева и рабочего дерева.
- Изменения в транзитивных зависимостях потребовались для согласования нового Next.js, ESLint-конфигурации и закрытия оставшихся уязвимостей. Все версии и контрольные суммы записаны в файле блокировки.

## Источники исходного отчёта npm

Список уникальных GHSA по каждому пакету (несколько записей одной рекомендации в разных диапазонах объединены):

- **@babel/core** (1): [GHSA-4x5r-pxfx-6jf8](https://github.com/advisories/GHSA-4x5r-pxfx-6jf8)
- **@humanfs/node** (1): [GHSA-p498-v437-472g](https://github.com/advisories/GHSA-p498-v437-472g)
- **ajv** (1): [GHSA-2g4f-4pwh-qvx6](https://github.com/advisories/GHSA-2g4f-4pwh-qvx6)
- **baseline-browser-mapping** (1): [GHSA-w5vr-8v7q-w6rv](https://github.com/advisories/GHSA-w5vr-8v7q-w6rv)
- **brace-expansion** (7): [GHSA-3jxr-9vmj-r5cp](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp), [GHSA-6j4f-fj2g-mc7p](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p), [GHSA-f886-m6hf-6m8v](https://github.com/advisories/GHSA-f886-m6hf-6m8v), [GHSA-mh99-v99m-4gvg](https://github.com/advisories/GHSA-mh99-v99m-4gvg), [GHSA-q2hr-2g5m-vwhr](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr), [GHSA-qhr7-859c-m2p7](https://github.com/advisories/GHSA-qhr7-859c-m2p7), [GHSA-rgw5-rvv9-x895](https://github.com/advisories/GHSA-rgw5-rvv9-x895)
- **browserslist** (2): [GHSA-73wf-gq98-2v4g](https://github.com/advisories/GHSA-73wf-gq98-2v4g), [GHSA-c83g-rgw3-j3cx](https://github.com/advisories/GHSA-c83g-rgw3-j3cx)
- **cross-spawn** (3): [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f)
- **flatted** (2): [GHSA-25h7-pfq9-p65f](https://github.com/advisories/GHSA-25h7-pfq9-p65f), [GHSA-rf6f-7fwh-wjgh](https://github.com/advisories/GHSA-rf6f-7fwh-wjgh)
- **js-yaml** (4): [GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh), [GHSA-52cp-r559-cp3m](https://github.com/advisories/GHSA-52cp-r559-cp3m), [GHSA-5p4m-2wfm-xmqj](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj), [GHSA-h67p-54hq-rp68](https://github.com/advisories/GHSA-h67p-54hq-rp68)
- **minimatch** (5): [GHSA-23c5-xmqv-rm74](https://github.com/advisories/GHSA-23c5-xmqv-rm74), [GHSA-3ppc-4f35-3m26](https://github.com/advisories/GHSA-3ppc-4f35-3m26), [GHSA-7r86-cg39-jmmj](https://github.com/advisories/GHSA-7r86-cg39-jmmj), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4), [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)
- **nanoid** (3): [GHSA-28wg-ghj8-5hjv](https://github.com/advisories/GHSA-28wg-ghj8-5hjv), [GHSA-2v37-7h3g-55p8](https://github.com/advisories/GHSA-2v37-7h3g-55p8), [GHSA-xwg4-73v4-xw9w](https://github.com/advisories/GHSA-xwg4-73v4-xw9w)
- **next** (42): [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw), [GHSA-267c-6grr-h53f](https://github.com/advisories/GHSA-267c-6grr-h53f), [GHSA-26hh-7cqf-hhc6](https://github.com/advisories/GHSA-26hh-7cqf-hhc6), [GHSA-2xp9-vwfh-vxw4](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4), [GHSA-36qx-fr4f-26g5](https://github.com/advisories/GHSA-36qx-fr4f-26g5), [GHSA-39w2-rjm5-chcv](https://github.com/advisories/GHSA-39w2-rjm5-chcv), [GHSA-3g8h-86w9-wvmq](https://github.com/advisories/GHSA-3g8h-86w9-wvmq), [GHSA-3x4c-7xq6-9pq8](https://github.com/advisories/GHSA-3x4c-7xq6-9pq8), [GHSA-4633-3j49-mh5q](https://github.com/advisories/GHSA-4633-3j49-mh5q), [GHSA-492v-c6pp-mqqv](https://github.com/advisories/GHSA-492v-c6pp-mqqv), [GHSA-4c39-4ccg-62r3](https://github.com/advisories/GHSA-4c39-4ccg-62r3), [GHSA-4jqv-mc3x-m676](https://github.com/advisories/GHSA-4jqv-mc3x-m676), [GHSA-673q-mjm6-r5xr](https://github.com/advisories/GHSA-673q-mjm6-r5xr), [GHSA-68g3-v927-f742](https://github.com/advisories/GHSA-68g3-v927-f742), [GHSA-6gpp-xcg3-4w24](https://github.com/advisories/GHSA-6gpp-xcg3-4w24), [GHSA-7qx7-33qx-rqx2](https://github.com/advisories/GHSA-7qx7-33qx-rqx2), [GHSA-89xv-2m56-2m9x](https://github.com/advisories/GHSA-89xv-2m56-2m9x), [GHSA-8h8q-6873-q5fj](https://github.com/advisories/GHSA-8h8q-6873-q5fj), [GHSA-955p-x3mx-jcvp](https://github.com/advisories/GHSA-955p-x3mx-jcvp), [GHSA-c4j6-fc7j-m34r](https://github.com/advisories/GHSA-c4j6-fc7j-m34r), [GHSA-cjq9-62q9-8jv4](https://github.com/advisories/GHSA-cjq9-62q9-8jv4), [GHSA-f3mh-rxg3-f5g2](https://github.com/advisories/GHSA-f3mh-rxg3-f5g2), [GHSA-f87g-xv8r-7p7x](https://github.com/advisories/GHSA-f87g-xv8r-7p7x), [GHSA-ffhc-5mcf-pf4q](https://github.com/advisories/GHSA-ffhc-5mcf-pf4q), [GHSA-ggv3-7p47-pfv8](https://github.com/advisories/GHSA-ggv3-7p47-pfv8), [GHSA-gx5p-jg67-6x7h](https://github.com/advisories/GHSA-gx5p-jg67-6x7h), [GHSA-h27x-g6w4-24gq](https://github.com/advisories/GHSA-h27x-g6w4-24gq), [GHSA-h64f-5h5j-jqjh](https://github.com/advisories/GHSA-h64f-5h5j-jqjh), [GHSA-jcc7-9wpm-mj36](https://github.com/advisories/GHSA-jcc7-9wpm-mj36), [GHSA-m99w-x7hq-7vfj](https://github.com/advisories/GHSA-m99w-x7hq-7vfj), [GHSA-mcj8-r9mp-w47p](https://github.com/advisories/GHSA-mcj8-r9mp-w47p), [GHSA-mg66-mrh9-m8jx](https://github.com/advisories/GHSA-mg66-mrh9-m8jx), [GHSA-mq59-m269-xvcx](https://github.com/advisories/GHSA-mq59-m269-xvcx), [GHSA-p293-qw3h-jr36](https://github.com/advisories/GHSA-p293-qw3h-jr36), [GHSA-p3m5-59mp-jv5r](https://github.com/advisories/GHSA-p3m5-59mp-jv5r), [GHSA-p9j2-gv94-2wf4](https://github.com/advisories/GHSA-p9j2-gv94-2wf4), [GHSA-pc58-hwjq-p385](https://github.com/advisories/GHSA-pc58-hwjq-p385), [GHSA-q4gf-8mx6-v5v3](https://github.com/advisories/GHSA-q4gf-8mx6-v5v3), [GHSA-q8wf-6r8g-63ch](https://github.com/advisories/GHSA-q8wf-6r8g-63ch), [GHSA-rhh4-g77r-r9qj](https://github.com/advisories/GHSA-rhh4-g77r-r9qj), [GHSA-vfv6-92ff-j949](https://github.com/advisories/GHSA-vfv6-92ff-j949), [GHSA-wfc6-r584-vfw7](https://github.com/advisories/GHSA-wfc6-r584-vfw7)
- **picomatch** (2): [GHSA-3v7f-55p6-f55p](https://github.com/advisories/GHSA-3v7f-55p6-f55p), [GHSA-c2c7-rcm5-vvqj](https://github.com/advisories/GHSA-c2c7-rcm5-vvqj)
- **postcss** (4): [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q), [GHSA-fxqj-rqcc-2cmp](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp), [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93), [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849)
- **semver** (1): [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)
- **sharp** (3): [GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj), [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c), [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w)
- **source-map-js** (1): [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)
- **zod** (1): [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)

## Проверки совместимости

- Чистая установка зависимостей: успешно; `npm ls --all`: без ошибок дерева. Нативный Sharp 0.35.6 загрузился, версия libvips 8.18.8.
- Полный и производственный `npm audit`: 0 уязвимостей; код завершения 0.
- ESLint, TypeScript и производственная сборка webpack: успешно, 258/258 страниц.
- `npm run test:indexnow` — 9/9; `npm run test:deploy` — 22/22.
- `node scripts/test-lead-email.mjs`: успешно, включая имитацию создания контактов, компаний и сделок, документы, отказы CRM/SMTP, обратную связь и партнёрскую заявку на несколько транспортных средств.
- `npm run check:bing-indexing`: 130 индексируемых URL (200), 71 удалённый URL (404/410), 40 форм без индексации, актуальная сборка и метаданные.
- Проверены карта сайта, внутренние ссылки, языковые словари (5175 строк), маршрутные страницы и профиль эксперта; 46 маршрутных URL с корректными canonical и hreflang, 0 критических языковых несоответствий. Четыре эвристических предупреждения о языке — перевод не менялся, требуется ручная проверка вне данной задачи.
- Проверки маршрутных улучшений, формы Беларусь–Польша, сведений об опыте, расчётных связей словарей и выбора связанных маршрутов: успешно.
- Реальный локальный HTTP: карта покрытия оптимизирована в WebP (640×659); неполные запросы всех трёх форм отклоняются с HTTP 400, партнёрский запрос с недопустимым Origin — HTTP 403.
- Сравнение семантических хешей 176 адресов между сборками Next.js 16.1.6 и 16.5.3: 0 изменений; реальные запросы на отправку в IndexNow не выполнялись.
- Полноценный интерактивный тест Chromium не завершён: браузерный исполняемый файл недоступен в среде. Проверены серверная отрисовка, HTTP и имитация обработчиков; ручная проверка пользовательских действий после развёртывания остаётся рекомендованной.

## Развёртывание и ограничения

- Перед развёртыванием проверить `node -v`, `npm -v` и версию Node.js, используемую PM2 (`pm2 describe greencard`). Из-за зависимостей инструментов разработки рекомендуется Node.js 24 либо поддерживаемая версия 22 не ниже 22.13. Не менять версию Node.js на рабочем сервере без отдельной проверки. Локальные проверки выполнялись на Node.js 24.24.0.
- После слияния в каталоге `/opt/site/greencard` выполнить `./deploy.sh greencard`. После завершения — `npm audit`, `npm audit --omit=dev`, `npm run indexnow:preview`, `pm2 list`.
- Во время чистой установки npm 11.21.3 предупредил о неподтверждённом postinstall уже существующего `unrs-resolver`; установка, ESLint, сборка и проверка разрешения зависимостей прошли. Не следует автоматически разрешать произвольные сценарии установки.
- Нулевой результат означает отсутствие известных проблем по базе npm на момент проверки, а не отсутствие любых потенциальных уязвимостей. Аудит ОС, Nginx, секретов, конфигурации сервера и самостоятельный тест на проникновение не входили в область задачи.
- Автоматический откат и непрерывность работы на время сборки не реализуются этим PR; параметры действующего сервера не изменялись.

Для повторной проверки используйте `npm ci --include=dev`, `npm audit`, `npm audit --omit=dev`. Не используйте `npm audit fix --force` на рабочем сервере.
