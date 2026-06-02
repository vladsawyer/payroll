# RBAC: Payroll Management

Статус: v1.0 final

Источник: REQUIREMENTS.md §2.1, §2.2, §2.3 + дополнения от architecture_refine (invite-flow, admin actions, notifications scope).

## 1. Роли

В системе три бизнес-роли (ENUM `user_role` = `curator | fd | docrole`). Отдельной admin-роли в MVP нет — ФД одновременно играет роль super-admin (DEC-016 / ED-023).

| Идентификатор | Название | Описание |
|---------------|----------|----------|
| `curator` | Куратор | Вводит время через таймшит, ведёт назначения разработчиков на проекты, переключает выплаты в статус «Готово к выплате», заполняет задачи на закрывающие документы, оформляет возмещения. Видит **только свои** назначения (`assignments` со своими проектами); исключение — модуль «Проекты» (все кураторы видят всех заказчиков для взаимозаменяемости). |
| `fd` | Финансовый директор | Управляет параметрами расчёта (workDays, активные валюты, курсы, спреды), статусами выплат (payment_ready/paid/deferred), разнесением сумм (PaymentSplits), утверждением/отклонением возмещений (с указанием `chargeTarget`), приглашением и управлением пользователями. Видит данные **всех** кураторов. В MVP — super-admin (нет отдельной admin-роли). |
| `docrole` | Документооборот | Ведёт справочник ЮЛ исполнителей (performers) с двойной юрисдикцией РФ + США и историей PII-полей, справочник плательщиков (contractors), формирует закрывающие документы для RUB-выплат в статусе `paid`, отмечает подпись ЭДО (`edo_signed`). Видит данные **всех** кураторов. Не имеет доступа к выплатам, возмещениям, проектам, параметрам расчёта. |

## 2. Permissions matrix

### 2.1. Бизнес-модули (из ТЗ §2.2)

| Модуль / действие | curator | fd | docrole |
|---|:---:|:---:|:---:|
| **Выплаты — таблица, ввод времени, статус «Готово»** (`/payments?month=...`) | R/W (свои) | R (все) | — |
| **Проекты — заказчики, проекты, команды, таймшит** (`/projects`, `/clients`) | R/W (видны все клиенты для взаимозаменяемости) | — | — |
| **Закрывающие документы — задачи куратора** (`/doc-tasks` куратор) | R/W (свои) | — | R (все, для аудита формирования) |
| **Настройка — назначения** (`/assignments`) | R/W (свои) | — | — |
| **Дашборд ФД** (`/dashboard`) | — | R | — |
| **Свод выплат — статусы, разнесение** (`/payments?range=true`, `/payments/{id}/splits`) | — | R/W | — |
| **Возмещения** (`/reimbursements`) | R/W (свои) | R/W (все, approve/reject/return/pay + chargeTarget) | — |
| **Параметры расчёта — курсы, рабочие дни** (`/rates/{month}`, `/calendar/{month}`) | R | R/W | — |
| **Закрывающие документы — формирование** (`/doc-tasks/{key}/form-docs`, `/doc-tasks/{key}/sign-edo`) | — | — | R/W |
| **Исполнители — реестр ЮЛ** (`/performers`) | — | — | R/W |
| **Плательщики — реестр** (`/contractors`) | — | — | R/W |

Условные обозначения: **R/W** — чтение + запись, **R** — только чтение, **—** — нет доступа.

### 2.2. Auth и пользователи (расширения из architecture_refine)

Аутентификация реализована на Better Auth (email/password, серверные сессии). Логические действия ниже отображаются на эндпойнты Better Auth (`/api/auth/*`) и прикладные маршруты Hono.

| Действие | curator | fd | docrole |
|---|:---:|:---:|:---:|
| Login (email/password, Better Auth) | ✅ | ✅ | ✅ |
| Logout (инвалидация сессии, Better Auth) | ✅ | ✅ | ✅ |
| Текущая сессия / пользователь (`GET /auth/me`, Better Auth `get-session`) | ✅ | ✅ | ✅ |
| Forgot / reset password (встроенный flow Better Auth) | ✅ self | ✅ self | ✅ self |
| Пригласить нового пользователя (`POST /auth/invite`) | ❌ | ✅ | ❌ |
| Превью invite (`GET /auth/invite/{token}`) | публично (по токену) | публично | публично |
| Принять invite (`POST /auth/invite/accept`) | публично (по токену) | публично | публично |
| Список пользователей (`GET /users`, Better Auth admin) | ❌ | ✅ | ❌ |
| Сменить роль / disable user (`PATCH /users/{id}`, Better Auth admin: setRole / ban) | ❌ | ✅ | ❌ |
| Soft-delete user (`DELETE /users/{id}`) | ❌ | ✅ (только при отсутствии активных записей; иначе 422) | ❌ |

> Примечание: классические JWT с access/refresh не используются — Better Auth держит серверную сессию в HttpOnly cookie и сам управляет её продлением и инвалидацией. «Refresh» в этой модели = валидная сессия в БД; logout/disable удаляют её.

### 2.3. Видимость данных (FACT-005 / FR-CUR-01 / FACT-006)

- **Куратор:**
  - `monthly_entries`, `doc_tasks`, `reimbursements`: `WHERE curator_user_id = self.id`.
  - `assignments`: `WHERE project_id IN (SELECT id FROM projects WHERE curator_user_id = self.id)`. **Важно:** маршрутизация выплат — через `monthly_entries.curator_user_id`, который берётся из `project_team_members.curator_user_id` (куратор-участник), не из `projects.curator_user_id` (куратор-проект). Это позволяет нескольким кураторам параллельно вести одного developer'а.
  - `clients`, `projects`, `project_team_members`, `timesheet_entries`: **видны все** (модуль «Проекты» — общий для взаимозаменяемости, FR-PROJ-01).
- **ФД:** видит все данные всех кураторов (включая чужие `monthly_entries`, `doc_tasks`, `reimbursements`, `payment_splits`).
- **DocRole:** видит все данные всех кураторов в рамках своих модулей (`performers`, `contractors`, `doc_tasks` для формирования).
- **Уведомления (`notifications`):** фильтруются по `for_role` — пользователь видит только записи своей роли (curator / fd / docrole).
- **soft-deleted сущности:** видны в исторических списках, помечены suffix-ом `[Отключён]`; не выбираются в качестве target новых операций.

### 2.4. Cross-role permissions (важные нюансы из ТЗ §4)

- **Куратор может перевести `not_ready → ready`** только при `is_rates_ready(assignment) = TRUE` (workDays > 0, для каждой не-RUB валюты `rate > 0`). Иначе StatusToggle disabled с disabledHint.
- **ФД не может перейти `payment_ready` или `paid`**, если `get_blocked_reason(entry) ≠ null` (нет contractor / performer / ЭДО не подписано).
- **ФД может перевести `payment_ready → paid`** только если для performer'а с `edo_enabled = TRUE` — `doc_tasks.edo_signed = TRUE`.
- **Куратор НЕ может редактировать `worked`/`adjustment` строки выплаты**, если `payment_status IN ('payment_ready', 'paid')` ИЛИ для разработчика существуют сплиты в этом месяце (FACT-018 / INV-24).
- **ФД НЕ может удалить сплиты** (`DELETE /payments/{dev}/splits`), если хоть один в `payment_ready` / `paid` (lockedForReset, INV-18).
- **Куратор может отложить выплату** (`POST /payments/{entry}/defer`) только если нет сплитов в `payment_ready` / `paid` для пары (month, dev_id) — INV-19.
- **DocRole может сформировать документы** (`POST /doc-tasks/{key}/form-docs`) только если куратор переключил `doc_ready = ready` с непустым `task` (FR-CUR-DOC-04).
- **DocRole может подписать ЭДО** (`POST /doc-tasks/{key}/sign-edo`) только при `doc_tasks.status = done`; этот вызов автоматически создаёт уведомление + email для ФД.

### 2.5. Реализация на уровне backend

- **Hono middleware `requireRole([...])`** на каждом защищённом маршруте; список разрешённых ролей задаётся в middleware.
- **Service-layer фильтрация** для куратора: все запросы по `monthly_entries`, `doc_tasks`, `reimbursements`, `assignments` автоматически добавляют `WHERE curator_user_id = self.id` на основе текущего пользователя из контекста Hono (`c.get('user')`), который проставляет auth-middleware Better Auth.
- **Роль в сессии:** `user.role` — дополнительное поле пользователя Better Auth; middleware читает его из текущей сессии (а не из JWT-claims).
- **Disabled user (`is_active = FALSE` / Better Auth ban):** auth-middleware отклоняет любой запрос с 401 «Аккаунт отключён»; активные сессии пользователя инвалидируются в БД при `is_active → FALSE`.
- **Rate limit:** login — 10/min/IP; mutating endpoints — 60/min/user; реализация на уровне приложения (in-memory / БД), без Redis.
