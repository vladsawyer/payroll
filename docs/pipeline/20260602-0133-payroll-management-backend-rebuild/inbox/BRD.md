# BRD: Payroll Management

Статус: v1.0 final

## 1. Контекст

Распределённой команде разработчиков нужен внутренний инструмент управления выплатами в multi-user backend-режиме: ввод отработанного времени куратором, расчёт сумм по двойной юрисдикции (РФ + США) с автоматической загрузкой курсов ЦБ РФ, статусные workflow выплат и возмещений, формирование закрывающих документов с признаком ЭДО. Существующая реализация — single-user SPA с хранилищем в localStorage — больше не покрывает потребности команды (несколько кураторов параллельно ведут одних и тех же разработчиков, плюс ФД и документооборот должны видеть и редактировать общую картину). Этот greenfield-rebuild переносит весь функциональный объём v13 на backend + БД, добавляет аутентификацию, invite-flow для новых пользователей и email-уведомления, при этом сохраняя бизнес-инварианты предметной области (формулы, статусы, юрисдикционные правила, маршрутизацию выплат в бакет куратора-участника).

## 2. Целевые пользователи

- **Куратор (`curator`).** Ведёт назначения разработчиков на проекты, вводит отработанные часы (через таймшит или напрямую), переключает выплаты в статус «Готово к выплате», управляет своими заказчиками и командами, заполняет задачи на закрывающие документы, оформляет возмещения расходов. Видит только свои назначения (фильтрация по `curatorId`); модуль «Проекты» — общий для всех кураторов для взаимозаменяемости.
- **Финансовый директор (`fd`).** Управляет параметрами расчёта (рабочие дни месяца, активные валюты, курсы, спреды), статусами выплат (`payment_ready`, `paid`, переход в `deferred`), разнесением сумм между плательщиками и ЮЛ исполнителей (split), утверждением/отклонением возмещений (с указанием `chargeTarget`), приглашением новых пользователей. Видит данные всех кураторов.
- **Документооборот (`docrole`).** Ведёт справочник ЮЛ исполнителей (РФ + США) с историей PII-полей, справочник плательщиков, формирует закрывающие документы для RUB-выплат в статусе `paid`, отмечает подпись ЭДО. Видит данные всех кураторов; не имеет доступа к выплатам и возмещениям.

## 3. Метрики успеха

**Backend NFR (small team profile).**
- До 20 одновременных пользователей.
- p95 latency на CRUD-эндпойнтах ≤ 500 ms.
- Доступность 99% (без HA-требования).
- RPO ≤ 24 ч, RTO ≤ 4 ч.
- Ежедневный бэкап PostgreSQL + WAL retention 7 дней.

**Бизнес-метрики (предметная область).**
- Cycle time выплаты: от `ready` (куратор подтвердил) до `paid` (ФД отметил факт) — целевой медианный показатель ≤ 5 рабочих дней.
- Error rate split-jurisdiction-validation: доля отклонённых сохранений сплита из-за неверной валютной пары (РФ↔РФ ≠ RUB, US↔US = RUB, контракт не существует) — целевой показатель < 5% от попыток сохранения.
- Уровень покрытия инвайтов: ≥ 90% приглашённых пользователей завершают регистрацию по invite-link в течение TTL (7 дней).
- Полнота закрывающих документов: ≥ 95% RUB-выплат в статусе `paid` получают `docTask.status = done` в текущем или следующем календарном месяце.

## 4. Scope MVP

В MVP входит полный функциональный объём v13 REQUIREMENTS.md с переносом в backend:

- **Auth и user management.** Login/logout на Better Auth (серверная сессия в HttpOnly cookie), password recovery через email, invite-flow от ФД, admin-экран ФД (список пользователей, disable, смена роли).
- **Sidebar и навигация.** Единый вертикальный сайдбар для всех ролей, переключатель темы (light/dark), bell-уведомления с unread-счётчиком.
- **Модуль «Выплаты» куратора.** Таблица выплат месяца, inline-edit `worked`/`adjustment`/`comment`, копирование назначений из прошлого месяца, модал-выписка с детализацией расчёта и копированием в буфер, переключатель статуса (StatusToggle), фильтры колонок, отложенная выплата (`deferred` + `deferredToMonth`), панель «Резерв выплат».
- **Модуль «Возмещения».** Полный цикл pending → sent → approved/rejected/returned → paid, категории (flight/hotel/food/fuel/equipment/representation/other), ФД-сторона с указанием `chargeTarget` (project/company), вкладка «Возмещения» в карточке проекта.
- **Модуль «Документы» куратора.** Заполнение `task` и переключение `docReady` для RUB-выплат в статусе `paid`.
- **Модуль «Настройка» куратора.** CRUD назначений (`assignments`) с защитой от дубля (UNIQUE по dev_id + project_id + role), inline-edit ставки с rateHistory.
- **Модуль «Проекты» куратора.** Трёхуровневая иерархия Заказчик → Проект → Команда → Участник, drill-down карточка участника с вкладками «Информация / Онбординг / 1:1 / События», `clientRoles[]` на заказчике.
- **Таймшит.** Сетка «участник × день», sticky-колонка ФИО, ввод часов с шагом 0.5 (max 24), FT-кнопка (заполняет 8 на каждый рабочий день toggle-ом), производственный календарь РФ, итоги «Исполнителю» / «Заказчику» / по дням, кнопка «→ В выплаты» (`syncToPayments`).
- **Модуль «Дашборд» ФД.** Агрегаты выплат по валютам и статусам, ЭДО-уведомления.
- **Модуль «Свод выплат» ФД.** Диапазон месяцев, MultiSelect-фильтры, ColumnFilter, группировка по разработчику, expand/collapse, FDAction для смены статуса, SplitUI для разнесения, summary-блок, генерация payout-text для копирования.
- **Модуль «Возмещения» ФД.** См. выше.
- **Модуль «Параметры расчёта» ФД.** Workdays месяца, currency picker (CBR_CURRENCY_LIST), `rate`/`nominal`/`buy`/`sell` per currency per month, ручной триггер CBR fetch.
- **Модуль «Документы» (DocRole).** Формирование закрывающих документов, отметка ЭДО.
- **Модуль «Исполнители» (DocRole).** Performer profile с РФ + US юрисдикциями одновременно, 30 чувствительных полей PII со снимком в `personal_data_history` при каждом изменении, под-форма договоров.
- **Модуль «Плательщики» (DocRole).** Contractor с одной юрисдикцией (RU XOR US), РФ-поля с префиксом `ru_*`, US-поля с префиксом `us_*`.
- **Курсы ЦБ.** Планировщик (cron-задача Bun-воркера): ежедневный fetch текущей даты в 06:00 Europe/Moscow + fetch архивной даты в LAST_WORK_DAY каждого месяца; retry 3 раза с exponential backoff; fallback на in-app уведомление ФД с кнопкой «Загрузить с ЦБ» вручную.
- **Уведомления.** In-app (polling каждые 30 с) + email на ключевые события (`edo_signed` → ФД, `reimbursement_returned` → куратор, `payment_paid` → куратор, `invite` → новый пользователь, `password_reset` → user).

## 5. Non-goals

В MVP **не делаем**:

1. **Multi-tenant архитектура.** Single-tenant, никакого `tenant_id` на таблицах; одна инсталляция = одна организация.
2. **ЭДО-интеграция с реальным провайдером** (Диадок / Контур.Диадок / СБИС). Только декларативный флаг `edo_enabled` и ручная отметка `edo_signed` через DocRole UI. Реальная интеграция — phase 2 backlog.
3. **Telegram / Push / WhatsApp уведомления.** Только in-app + email. Telegram отклонён осознанно (требует линковки аккаунта).
4. **Импорт из существующего localStorage SPA.** Чистый старт + seed-данные §1.3 ТЗ (5 демо-пользователей в dev/staging). Реальной миграции нет.
5. **i18n-инфраструктура.** ru-RU only, без i18n-библиотек и инфраструктуры локализации. Прямые русские строки в компонентах; числа/даты через `Intl.NumberFormat('ru-RU')` / `Intl.DateTimeFormat('ru-RU')`.
6. **Mobile-приложение и mobile-first responsive.** Desktop-first; Chrome 100+ / Firefox 100+ / Safari 15+.
7. **SSR / SEO.** Внутренний tool под auth-gate; SPA + REST API.
8. **HA / multi-AZ deployment.** Одна VM с docker-compose; availability 99% MVP.
9. **Real-time updates через WebSocket/SSE.** Только polling /api/v1/notifications каждые 30 с.
10. **File storage (S3-compatible).** В MVP нет загрузки PDF договоров и attach'ей к возмещениям; только метаданные договоров в БД.
11. **PII encryption at rest** (column encryption). Phase 2; в MVP — disk encryption + restricted DB access.
12. **General audit log** изменений всех сущностей. Сохраняется только `performer_personal_data_history` (как в FR-DOC-PERF-05); на остальных таблицах — `updated_at` + `updated_by` без before/after-снимков.

## 6. Функциональные требования

### UR-1. Аутентификация по email и паролю

Описание: пользователь входит в систему по email и паролю (Better Auth); при успешной аутентификации создаётся серверная сессия в HttpOnly cookie. По умолчанию открывается секция, соответствующая роли (curator/fd → `payments`, docrole → `closingDocs`).

Критерии приёмки:
- Когда пользователь вводит верную пару email + пароль → Better Auth создаёт серверную сессию (cookie), переход на default-секцию роли.
- Когда пользователь вводит неверный пароль → отображается «Неверный пароль или email», сессия не создаётся, инкрементируется счётчик попыток (серверный rate-limit на уровне приложения).
- Когда счётчик login-попыток с одного IP превышает 10/мин → дальнейшие попытки отклоняются на 15 минут (rate limit).
- Когда сессия истекает (`session.expires_at`) → Better Auth продлевает/пересоздаёт сессию по валидному cookie; невалидная сессия → редирект на login.
- Когда пользователь нажимает «Выйти» → сессия инвалидируется в БД (Better Auth signout), cookie очищается.

### UR-2. Invite-flow для новых пользователей

Описание: ФД приглашает нового пользователя по email (с указанием роли); получатель регистрируется по одноразовой ссылке.

Критерии приёмки:
- Когда ФД заполняет форму `POST /auth/invite` с email и ролью (`curator|fd|docrole`) → backend генерирует токен (TTL 7 дней), сохраняет hash в `user_invites`, отправляет email с ссылкой `/invite/accept?token=...`.
- Когда получатель открывает ссылку → backend через `GET /auth/invite/{token}` возвращает превью (имя пригласившего, email, роль).
- Когда получатель заполняет имя и пароль и подтверждает → Better Auth создаёт учётную запись (`user` + credentials), `user_invites.accepted_at` устанавливается, отправляется welcome-email.
- Когда токен просрочен или уже использован → 422 «Ссылка недействительна или истекла».
- Когда email уже существует в `user` → 422 «Пользователь с таким email уже зарегистрирован».

### UR-3. Управление пользователями (ФД-admin)

Описание: ФД видит список пользователей, может отключать аккаунты и менять роли.

Критерии приёмки:
- Когда ФД открывает `/admin/users` → таблица: имя, email, роль, последний вход, статус (active/disabled).
- Когда ФД нажимает «Отключить» на пользователе → `user.is_active = FALSE` (ban через Better Auth admin), активные сессии пользователя инвалидируются.
- Когда отключённый пользователь пытается войти → 401 «Аккаунт отключён».
- Когда ФД меняет роль через `PATCH /users/{id}` → роль обновляется, пользователь при следующем запросе видит новый набор разрешений.
- Когда ФД пытается удалить пользователя через `DELETE /users/{id}` при существующих `monthly_entries` с его `curator_user_id` → 422 «У пользователя есть активные выплаты»; ФД должен сначала переназначить или soft-delete.
- Удалённый soft-delete'ом пользователь отображается в исторических списках как `[Отключён] <name>`.

### UR-4. Управление заказчиками (clients) и ролями (clientRoles)

Описание: куратор создаёт заказчиков с описанием и `defaultCurrency`; каждый заказчик имеет набор ролей (тарифов).

Критерии приёмки:
- Когда куратор создаёт заказчика через `POST /clients` → создаётся `clients`-запись с `curator_user_id` = `self.id`, `default_currency`, `description`.
- Когда куратор открывает заказчика → видит вкладки «Информация / Проекты / Команда / Роли заказчика».
- Когда куратор создаёт `client_role` (роль + `rate_type` + `rate` + `currency`) → запись добавляется в `client_roles` с FK на client.
- Когда куратор пытается удалить роль, на которой висит активное назначение → 422 «Роль используется в назначениях».
- Все кураторы видят всех заказчиков (FACT-006 — для взаимозаменяемости).

### UR-5. Управление проектами (projects)

Описание: проект принадлежит заказчику, имеет куратора-владельца и команду. Поддерживается список подпроектов.

Критерии приёмки:
- Когда куратор создаёт проект через `POST /projects` с указанием `client_id`, имени, описания и опциональных подпроектов → запись создаётся.
- Когда куратор открывает проект → видит вкладки «Информация / Команда / Возмещения».
- Когда проект удаляется soft-delete'ом (`deleted_at`) → его участники, выплаты и таймшиты остаются доступными в исторических списках, но не выбираются как target новых операций.

### UR-6. Управление участниками команды проекта (projectTeam)

Описание: участник команды — связь developer ↔ project с собственной ставкой, юр.лицом исполнителя, куратором-владельцем; имеет историю ставок, события (onboard/offboard/rate_change/note/access), системные доступы и 1:1 заметки.

Критерии приёмки:
- Когда куратор добавляет участника в команду (`POST /projects/{id}/team`) с указанием developer, performer, client_role, curator_user_id, start_date → создаётся `project_team_members` + событие `onboard` в `project_team_events`.
- Когда куратор меняет ставку участника → создаётся запись в `project_team_rate_history` с `effective_from`/`effective_to` и событие `rate_change`.
- Когда куратор отключает участника (`active = FALSE`, end_date) → событие `offboard`.
- Когда куратор открывает карточку участника → 4 вкладки: «Информация / Онбординг (system_access) / 1:1 (notes) / События».
- Куратор-владелец участника — это `curator_user_id` в `project_team_members`, не `project.curator_user_id` (FACT-006). Этот же `curator_user_id` используется при `syncToPayments` для маршрутизации в бакет.

### UR-7. Onboarding-чеклист и системные доступы

Описание: для каждого участника команды куратор отмечает доступы к системам (Jira, Claude, Confluence, Zoom) с датами выдачи и отзыва.

Критерии приёмки:
- Когда куратор отмечает выдачу доступа к Jira → запись в `project_team_system_access` (system = 'Jira', granted_date = today), событие `access` в feed'е.
- Когда куратор отзывает доступ → `revoked_date` устанавливается, событие `access`.
- Список систем — фиксированный ENUM `Jira | Claude | Confluence | Zoom`.

### UR-8. 1:1 заметки и события участника

Описание: куратор ведёт 1:1 встречи с участником (свободный текст с датой); все ключевые действия (onboard, offboard, rate_change, note, access) накапливаются в едином event-feed.

Критерии приёмки:
- Когда куратор добавляет 1:1 заметку через `POST /projects/{id}/team/{memberId}/notes` с `date` и `text` → запись в `project_team_notes` + событие `note` в `project_team_events`.
- Когда куратор открывает вкладку «События» → лента событий по убыванию даты с фильтром по типу.

### UR-9. Управление ЮЛ исполнителей (performers) с двойной юрисдикцией

Описание: DocRole ведёт справочник ЮЛ разработчиков; performer может одновременно иметь и РФ-блок (`org_form_ru_performer` ∈ {Самозанятый, ИП, ООО, ФЛ}), и US-блок (`org_form_us_performer` ∈ {LLC, Sole Proprietorship, INC, Other}).

Критерии приёмки:
- Когда DocRole создаёт performer'а → форма с двумя секциями (РФ + США), любая из них может быть заполнена.
- Когда DocRole меняет любое из 30 PERSONAL_DATA_FIELDS (orgForm/fullName/phone/email/region/district/city/street/inn/kpp/ogrnip/rs/bankName/bik/ks/emergencyName/emergencyRelation/emergencyPhone/usOrgForm/orgName/usFullName/regAddress/regBody/regDate/regNumber/beneficiary/usBankName/swift/iban/usPhone/usEmail) → snapshot всех 30 полей сохраняется в `performer_personal_data_history.snapshot` (JSONB) с `saved_at`.
- Когда DocRole открывает историю performer'а → таблица снимков по убыванию `saved_at` с возможностью diff между двумя версиями.
- Когда DocRole удаляет performer'а с активными `project_team_members` или `monthly_entries` → 422; нужен soft-delete.
- РФ-поля у performer'а — без префикса (например `phone`, `email`, `rs`, `bik`); US-поля — частично без префикса (`orgName`, `regAddress`, `beneficiary`, `swift`, `iban`, `usBankName`) — намеренная асимметрия из ТЗ §3.9 / Приложение D.17.

### UR-10. Управление договорами исполнителя (performer_contracts)

Описание: для каждого performer'а есть подформа договоров — связь performer + contractor + jurisdiction + флаг `contract_exists` + шаблон + дата.

Критерии приёмки:
- Когда DocRole создаёт договор через `POST /performers/{id}/contracts` с указанием `contractor_id`, `jurisdiction` (RU|US), `contract_exists`, `template`, `contract_date` → запись в `performer_contracts`.
- Когда юрисдикция договора = RU, доступные плательщики — только `contractors.jurisdiction = 'RU'`; аналогично для US.
- Когда `contract_exists = false` для пары (performer, contractor) — попытка сохранить сплит для этой пары будет отклонена (см. UR-20).

### UR-11. Управление плательщиками (contractors)

Описание: DocRole ведёт справочник плательщиков; contractor имеет ровно одну юрисдикцию (RU XOR US).

Критерии приёмки:
- Когда DocRole создаёт contractor через `POST /contractors` с `jurisdiction` (RU|US), `org_form` (`org_form_ru_contractor` ∈ {ИП, ООО} или `org_form_us_contractor` ∈ {LLC, INC, Other}) → запись создаётся.
- РФ-блок плательщика — поля с префиксом `ru_*` (`ru_phone`, `ru_email`, `ru_bank_account`, `ru_bank_bik`, `ru_address`, `ru_bank_name`, `ru_bank_corr_account`).
- US-блок — поля с префиксом `us_*` (`us_company_name`, `us_reg_authority`, `us_bank`, `us_beneficiary`, `us_swift`, `us_iban`, `us_full_name`).
- Helper `display_contractor(contractor)` (единая функция, см. FINDING-008) возвращает отображаемое имя с учётом юрисдикции.

### UR-12. Справочник разработчиков (developers)

Описание: developer — физлицо-разработчик (ФИО). Используется как FK в assignments, project_team_members, performer.dev_id.

Критерии приёмки:
- Когда куратор создаёт developer через `POST /developers` с `name` → запись создаётся.
- Когда developer удаляется при существующих assignments или project_team_members → 422; нужен soft-delete.

### UR-13. Назначения куратора (assignments) с защитой от дубля

Описание: assignment — упрощённая связь developer ↔ project ↔ role с тарифом, валютой выплаты, плательщиком; используется в таблице выплат куратора.

Критерии приёмки:
- Когда куратор создаёт назначение через `POST /assignments` с `dev_id`, `project_id`, `role`, `rate_type` (monthly|hourly), `rate`, `rate_currency`, `payout_currency`, `contractor_id` → запись создаётся.
- Существует UNIQUE-индекс `(dev_id, project_id, role)` — попытка создать дубль возвращает 422 «Назначение уже существует» (FR-NEW-12 / FR-CUR-SETUP-04).
- Когда куратор меняет ставку → запись в `assignment_rate_history` с `effective_from`, `changed_at`; новые `monthly_entries` используют новую ставку.
- Когда `syncToPayments` создаёт `monthly_entries` из таймшита и в `assignments` нет соответствующей строки — assignment создаётся автоматически (см. UR-22).

### UR-14. Эффективная ставка с двумя контекстами

Описание: в системе используются две разные функции эффективной ставки (CONFLICT-001 → разрешён сохранением обеих с разными именами):
- `get_effective_assignment_rate(assignment, month)` — для `assignments`: сравнение по началу месяца `YYYY-MM-01`, ищется последняя запись с `effective_from <= month_start`.
- `get_effective_member_rate(member, month)` — для `project_team_members`: сравнение по середине месяца `YYYY-MM-15`, проверяется `effective_from <= month_mid <= effective_to`.

Критерии приёмки:
- Когда расчёт выплаты по `monthly_entries[id]` обращается к `assignment_rate_history` → используется `get_effective_assignment_rate`.
- Когда таймшит-grid или ProjectsView показывает текущую ставку участника → используется `get_effective_member_rate`.
- Имена функций разные; путаница недопустима (FACT-020).

### UR-15. Месячные выплаты (monthly_entries) — CRUD куратора

Описание: куратор видит свои выплаты за месяц; редактирует `worked` и `adjustment`; добавляет комментарий.

Критерии приёмки:
- Когда куратор открывает `/payments?month=YYYY-MM` → таблица: Разработчик, Проект, Роль, Вид, Ставка, Отработано, К выплате, Статус, Комментарий, Плательщик, ЮЛ исполнителя.
- Поля «Отработано» и «Корректировка» редактируемы только если статус не в (`payment_ready`, `paid`) И для разработчика нет `payment_splits` в текущем месяце (FACT-018).
- При первом открытии месяца автоматически копируются актуальные назначения из предыдущего месяца (FR-CUR-03); если предыдущего нет — все `my_assignments`.
- Клик по сумме «К выплате» открывает модал-выписку с детализацией (`calc_payout`-результат + кнопка «Скопировать»).
- Существует UNIQUE-индекс `(month, curator_user_id, assignment_id)` (FINDING-009).

### UR-16. Статусный workflow выплаты (5 статусов + переходы)

Описание: `payment_status` ENUM = `not_ready | ready | deferred | payment_ready | paid`. Переходы:
- Куратор: `not_ready ↔ ready` (при `is_rates_ready = true`), `ready/not_ready → deferred` (через кнопку 🕐).
- ФД: `ready → {payment_ready, deferred}`, `deferred → {ready, payment_ready}`, `payment_ready → {ready, paid}`, `paid → payment_ready` (откат).

Критерии приёмки:
- Когда куратор нажимает StatusToggle → backend проверяет `is_rates_ready(assignment)` (workDays>0, для каждой не-RUB валюты есть `rate > 0`). При успехе статус меняется; при неуспехе — disabledHint с перечнем недостающих параметров (FR-CUR-07).
- Когда ФД меняет статус → backend проверяет переход по таблице `FD_TRANSITIONS`, `get_blocked_reason` (нет contractor → «Не выбран плательщик», нет performer → «Не выбран получатель», edo_enabled=true И edo_signed=false → «ЭДО не подписано»).
- Все смены статуса используют compound-guard (FINDING-010): `UPDATE ... SET status=$new, version=version+1 WHERE id=$id AND status=$expected_from AND version=$version`; на mismatch — 409 Conflict с current_state.
- `not_ready` для нового entry устанавливается явно при создании (DEFAULT, не NULL — TR-4, CONFLICT-005).

### UR-17. Отложенные выплаты (deferred + deferredToMonth)

Описание: куратор откладывает выплату на следующий месяц через кнопку 🕐; ФД может также переводить в/из `deferred`.

Критерии приёмки:
- Когда куратор нажимает 🕐 → модал выбора месяца (по умолчанию следующий); подтверждение вызывает `POST /payments/{entry_id}/defer` с `deferred_to_month`.
- Backend проверяет: для разработчика не существует `payment_splits` со статусом `payment_ready` или `paid` (FINDING-011); иначе 422 «Нельзя отложить выплату при существующих готовых сплитах».
- Когда куратор нажимает ✕ «Снять отсрочку» → `DELETE /payments/{entry_id}/defer` → `payment_status = not_ready`, `deferred_to_month = NULL`.
- В таблице выплат при `payment_status = 'deferred'` отображается фиолетовый бейдж «🕐 [Месяц]» + ✕.

### UR-18. Панель «Резерв выплат»

Описание: над таблицей выплат для одиночного месяца отображается фиолетовый блок «📦 Резерв выплат» с входящими (`deferred_to_month = selectedMonth`) и исходящими (`payment_status = 'deferred'` в текущем месяце) отсрочками.

Критерии приёмки:
- Когда куратор открывает выплаты одиночного месяца (не диапазон) → запрос возвращает оба списка.
- Когда куратор открывает диапазон месяцев — панель резерва скрыта.
- В панели для каждой отсрочки указывается developer, проект, сумма, исходный/целевой месяц.

### UR-19. Свод выплат ФД (диапазон + фильтры + summary)

Описание: ФД видит сводную таблицу выплат за месяц или диапазон, с MultiSelect-фильтрами и группировкой по разработчику.

Критерии приёмки:
- Когда ФД открывает `/payments?month=YYYY-MM[&range=true&end_month=YYYY-MM]` → таблица выплат всех кураторов в этом периоде.
- Фильтры: developer_ids, project_ids, payment_statuses, payer_ids, curator_ids (MultiSelect) + ColumnFilter по колонкам.
- Группировка по разработчику: expand/collapse; в свёрнутом состоянии — суммы по валютам.
- Под таблицей — summary с 6 секциями (по статусам + по валютам).
- Кнопка «Скопировать выписку» → `GET /payments/{entry_id}/payout-text` возвращает форматированный текст.

### UR-20. Разнесение выплат на сплиты (PaymentSplits)

Описание: ФД разносит выплату разработчика на несколько строк (плательщик + ЮЛ исполнителя + сумма + валюта + дата). Сплит-ENUM статусов = `not_ready | ready | payment_ready | paid` (без `deferred` — FINDING-011).

Критерии приёмки:
- Когда ФД сохраняет сплит через `POST /payments/{dev_id}/splits?month=YYYY-MM` → backend валидирует:
  - Юрисдикционные правила (FACT-012): performer RU + contractor RU → только `RUB`; performer US + contractor US → активные не-RUB валюты; смешанные пары — все активные валюты.
  - Существует контракт: `performer_contracts` с указанным `contractor_id` и `contract_exists = true`.
  - monthly_entry для (month, dev) не в статусе `not_ready` или `deferred`.
  - При нарушении — 422 с конкретной причиной.
- Когда ФД пытается удалить все сплиты через `DELETE /payments/{dev_id}/splits?month=YYYY-MM` → backend проверяет, что ни один split не в `payment_ready` или `paid` (lockedForReset, FACT-018).
- Когда ФД пытается установить `status = deferred` для split → 422 «deferred неприменим к сплитам».
- Смена статуса сплита использует compound-guard.

### UR-21. Лочки редактирования (isRatesReady, lockedForReset, getBlockedReason)

Описание: pre-condition guards переносятся в backend как явные проверки.

Критерии приёмки:
- `is_rates_ready(assignment, month)` возвращает true только если `rates[month].work_days > 0` и для каждой не-RUB валюты в (`rate_currency`, `payout_currency`) существует `rate_currencies.rate > 0`.
- `locked_for_reset(month, dev_id)` = true если хотя бы один split в `payment_ready` или `paid`.
- `get_blocked_reason(entry)` возвращает строковую причину блокировки или null.
- Все три helper'а — статичные методы на сервисном слое, доступны для UI через GET-эндпойнт `/payments/{entry_id}/guards`.

### UR-22. Таймшит (часы × участник × день)

Описание: единая для всех проектов заказчика сетка ввода часов. Хранится в `timesheet_entries.days` (JSONB: `{ "1": 8, "3": 4, ... }`); ключи — строки `"1".."31"`.

Критерии приёмки:
- Когда куратор открывает таймшит месяца проекта → сетка с участниками (строки) × днями (колонки).
- Колонка ФИО — sticky `left: 0; z-index: 2`.
- Ячейки выходных (определяются `Date.getDay()`) — серый фон, ввод недоступен.
- Рабочие ячейки — input number, step 0.5, min 0, max 24.
- FT-кнопка ставит 8 на каждый рабочий день месяца для участника (toggle: повторный клик очищает).
- workDays/workHours берутся из `rates[month].work_days` или fallback из `prod_calendar`.
- Колонка «Ч итого» подсвечивается оранжевым при переработке (totalHours > workHours).
- Итоги по дню (tfoot), итого «Исполнителю» (одна валюта), итого «Заказчику» (мультивалютная группировка).

### UR-23. Sync to payments (таймшит → monthly_entries)

Описание: кнопка «→ В выплаты» переносит часы из таймшита в `monthly_entries` с маршрутизацией по `m.curator_user_id` (FACT-006).

Критерии приёмки:
- Когда куратор нажимает «→ В выплаты» → `POST /clients/{id}/timesheet/sync-to-payments?month=YYYY-MM` с обязательным `Idempotency-Key` header (FINDING-009).
- Backend в одной транзакции: для каждого участника команды с totalHours > 0 — создаёт/обновляет `monthly_entries` (UNIQUE по `month`, `curator_user_id`, `assignment_id`); если assignment нет — создаёт автоматически.
- workedVal: для monthly — `round((totalHours/8) * 100) / 100`; для hourly — `totalHours`.
- Записи `monthly_entries` уже в `paid` — пропускаются (skipped), не перезаписываются.
- Response: `{ created: int, updated: int, skipped: int, errors: [...] }`.
- На ошибке середины — full rollback.
- Повторный вызов с тем же `Idempotency-Key` возвращает тот же результат без повторного применения.
- Кнопка disabled если `totalFilledHours === 0`.

### UR-24. Возмещения куратора (CRUD + state machine)

Описание: куратор оформляет возмещение расходов. State machine = `pending → sent → approved | rejected | returned → paid`. Статус `ready` исключён (FINDING-003 / FR-NEW-14).

Критерии приёмки:
- Когда куратор создаёт reimbursement через `POST /reimbursements` с `dev_id`, `project_id`, `category` ∈ {flight, hotel, food, fuel, equipment, representation, other}, `amount`, `currency`, `description`, `desired_pay_date`, опционально `other_text` (если category=other) → статус = `pending`.
- Когда куратор нажимает «Отправить ФД» (`POST /reimbursements/{id}/send`) → `pending → sent`.
- Когда возмещение в статусе `returned` — кнопка «Исправить и переотправить» → `returned → sent`, `return_comment` очищается.
- Куратор может редактировать только в статусах `pending` и `returned`.
- Куратор может удалить только в статусе `pending`.
- Куратор видит только свои возмещения (`created_by = self.id`).

### UR-25. Возмещения ФД-сторона (approve/reject/return + chargeTarget)

Описание: ФД утверждает, отклоняет или возвращает на доработку; устанавливает `charge_target` (`project | company`).

Критерии приёмки:
- Когда ФД нажимает «Утвердить» (`POST /reimbursements/{id}/approve`) → `sent | pending → approved` с обязательным `charge_target`; `approved_at = NOW()`, `approved_by = self.id` (TR-5, FIXED CONFLICT-004).
- Когда ФД нажимает «Отклонить» (`POST /reimbursements/{id}/reject`) → `→ rejected`.
- Когда ФД нажимает «Вернуть на доработку» (`POST /reimbursements/{id}/return`) с `return_comment` → `→ returned`.
- Когда ФД нажимает «Оплачено» (`POST /reimbursements/{id}/pay`) → `approved → paid`.
- `charge_target` доступен ФД во всех статусах кроме `rejected`.

### UR-26. Возмещения на вкладке проекта

Описание: на L3 проекта есть вкладка «Возмещения», показывающая все reimbursements проекта с группировкой по куратору.

Критерии приёмки:
- Когда куратор открывает вкладку «Возмещения» проекта → таблица всех reimbursements по этому проекту, сгруппированных по `created_by` (куратор), с суммами per status.

### UR-27. Задачи на закрывающие документы (doc_tasks)

Описание: для каждой RUB-выплаты в статусе `paid` куратор заполняет `task` и переключает `doc_ready`.

Критерии приёмки:
- Когда выплата переходит в статус `paid` И `payout_currency = 'RUB'` → создаётся запись в `doc_tasks` (`month`, `curator_user_id`, `dev_id`, `status = pending`, `doc_ready = not_ready`); UNIQUE-индекс по этой тройке.
- Когда куратор заполняет `task` (свободный текст) и переключает `doc_ready` в `ready` → требуется непустой `task`; иначе 422.
- Когда DocRole нажимает «Сформировать документы» (`POST /doc-tasks/{key}/form-docs`) → `status = done`.

### UR-28. ЭДО-флаг (декларативный)

Описание: подпись ЭДО — декларативный признак на performer'е и doc_task'е.

Критерии приёмки:
- На performer'е поле `edo_enabled: boolean`; при `edo_enabled = true` → ФД не может перевести выплату в `payment_ready`/`paid`, пока `doc_tasks.edo_signed = false` (`get_blocked_reason` → «ЭДО не подписано»).
- Когда DocRole нажимает «Подписать ЭДО» (`POST /doc-tasks/{key}/sign-edo`) → `edo_signed = true`, `edo_signed_at = NOW()`; создаётся уведомление для ФД (`type = edo_signed`, `for_role = fd`); отправляется email ФД.
- Реальной интеграции с Диадок/Контур/СБИС в MVP нет (DEC-014).

### UR-29. Параметры расчёта месяца (rates + currencies)

Описание: ФД управляет параметрами месяца — `work_days`, активные валюты, `rate`/`nominal`/`buy`/`sell` per currency.

Критерии приёмки:
- Когда ФД открывает `/rates/{month}` → форма: `work_days` (default из PROD_CALENDAR), таблица активных валют.
- Currency picker берёт из CBR_CURRENCY_LIST (52 валюты); RUB/USD/EUR — базовые.
- При активации новой валюты — заполняются `rate`, `nominal`, `buy` (default 0), `sell` (default 0).
- При нажатии «Загрузить с ЦБ» (`POST /rates/{month}/fetch-cbr`) → ручной триггер CBR fetch; обновляются только `rate` и `nominal`, спреды не перезаписываются.

### UR-30. Авто-загрузка курсов ЦБ (планировщик / cron)

Описание: фоновая задача в 06:00 Europe/Moscow ежедневно фетчит курсы текущего дня; в LAST_WORK_DAY каждого месяца — фетчит архивную дату.

Критерии приёмки:
- Планировщик (cron Bun-воркера) запускает задачу `fetch_cbr_daily` в 06:00 МСК.
- Задача обращается к `https://www.cbr-xml-daily.ru/daily_json.js` (текущая) или `archive/YYYY/MM/DD/daily_json.js` (исторические).
- При успехе обновляются `rate_currencies.rate` и `nominal` для всех активных валют; `rates.last_auto_fetch = NOW()`.
- Спред (`buy`/`sell`) не перезаписывается.
- Retry: 3 раза с exponential backoff (1с, 5с, 25с).
- На исчерпание retry — лог в Sentry + in-app уведомление ФД («Не удалось загрузить курсы ЦБ — загрузите вручную») + email ФД.

### UR-31. Дашборд ФД

Описание: ФД видит агрегированную картину месяца — суммы выплат по валютам, по статусам, ЭДО-уведомления.

Критерии приёмки:
- Когда ФД открывает `/dashboard?month=YYYY-MM` → 3 секции: «По валютам» (RUB/USD/EUR/...), «По статусам» (5 статусов выплат), «ЭДО-нотификации» (список несигнатурных).

### UR-32. Уведомления (in-app + email)

Описание: уведомления — append-only записи с `for_role`-фильтрацией; bell в sidebar с unread-счётчиком; email-канал для ключевых событий.

Критерии приёмки:
- Когда происходит триггерное событие (edo_signed → fd, reimbursement_returned → curator, payment_paid → curator, invite → user, password_reset → user) → создаётся запись `notifications` + (для email-релевантных событий) фоновая задача воркера на отправку email (через Resend).
- Frontend опрашивает `GET /notifications?role=...` каждые 30 с.
- Клик по уведомлению вызывает `PATCH /notifications/{id}/read` (read_at = NOW()).
- Bell в sidebar (FR-NAV-08) отображается только при наличии непрочитанных.
- WebSocket/SSE не используется (polling достаточно для small team).
