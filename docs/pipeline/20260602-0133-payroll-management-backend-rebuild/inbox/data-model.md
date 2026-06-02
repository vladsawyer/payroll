# Data Model

Статус: v1.0 final

Источник: `08-technical-design.md` §4 + Architecture Refine Delta 2 (FINDING-006/008/009/010/011/020). СУБД: PostgreSQL 17. ORM: Drizzle ORM (+ `drizzle-kit` для миграций: `db:generate` / `db:migrate` / `db:push`). Идентификаторы — `text` (`crypto.randomUUID()`, совместимо с Better Auth). Типы указаны в терминах PostgreSQL / Drizzle pg-core (`varchar`, `text`, `numeric`, `jsonb`, `boolean`, `date`, `timestamp` с `withTimezone`). ENUM-ы — `pgEnum`. Все timestamps — `timestamptz` (UTC).

## 1. Сущности

### 1.1. Identity / Access

#### `user` (Better Auth)

Базовая таблица пользователя Better Auth, расширенная доменными полями (`role`, `is_active`, soft-delete). Хеширование пароля и связанные сущности аутентификации (`session`, `account`, `verification`) управляются Better Auth — отдельная колонка `password_hash` не заводится (учётные данные хранятся в `account`).

| Поле | Тип | Ограничения / Описание |
|------|-----|------------------------|
| id | text | PK (`crypto.randomUUID()`) |
| email | varchar(255) | UNIQUE, NOT NULL |
| name | varchar(255) | NOT NULL |
| email_verified | boolean | NOT NULL DEFAULT FALSE (Better Auth) |
| image | text | NULL (Better Auth) |
| role | `user_role` ENUM (`curator|fd|docrole`) | NOT NULL (доп. поле Better Auth) |
| is_active | boolean | NOT NULL DEFAULT TRUE; FALSE = disabled / banned (FINDING-020) |
| last_login_at | timestamptz | NULL |
| created_at | timestamptz | NOT NULL DEFAULT NOW() |
| updated_at | timestamptz | NOT NULL DEFAULT NOW() |
| updated_by | text | NULL, FK user.id ON DELETE SET NULL |
| deleted_at | timestamptz | NULL (soft-delete) |

Индексы: `idx_user_email` UNIQUE (email) WHERE deleted_at IS NULL; `idx_user_role` (role).

> Better Auth дополнительно создаёт и обслуживает таблицы `session` (серверные сессии: `token`, `expires_at`, `ip_address`, `user_agent`, `user_id`), `account` (учётные данные / провайдеры: password hash, `provider_id`, …) и `verification` (токены подтверждения и сброса пароля). Их схему генерирует Better Auth; здесь они не детализируются.

#### `user_invites`

Invite-flow (DEC-016 / ED-023).

| Поле | Тип | Ограничения / Описание |
|------|-----|------------------------|
| id | text | PK |
| email | varchar(255) | NOT NULL |
| role | `user_role` ENUM | NOT NULL |
| token_hash | varchar(64) | NOT NULL, UNIQUE (sha256 от одноразового токена) |
| invited_by | text | NOT NULL, FK user.id ON DELETE RESTRICT |
| expires_at | timestamptz | NOT NULL (DEFAULT NOW() + INTERVAL '7 days') |
| accepted_at | timestamptz | NULL |
| accepted_user_id | text | NULL, FK user.id ON DELETE SET NULL |
| created_at | timestamptz | NOT NULL DEFAULT NOW() |

Индексы: `idx_user_invites_email` (email); `idx_user_invites_token_hash` UNIQUE.

#### Сброс пароля (Better Auth)

Self-service password reset реализован встроенным flow Better Auth (forgot / reset password). Токены подтверждения и сброса хранятся в управляемой Better Auth таблице `verification` (`identifier`, `value`, `expires_at`, TTL ~30 минут). Отдельная прикладная таблица `password_resets` не заводится.

### 1.2. Hierarchy: Clients / Projects / Developers

#### `clients`

Заказчик (верх иерархии).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| name | varchar(255) | NOT NULL |
| curator_user_id | text | NOT NULL, FK user.id ON DELETE RESTRICT (NO CASCADE — FINDING-020) |
| default_currency | varchar(3) | NULL (например `'RUB'`) |
| description | text | NULL |
| created_at, updated_at, updated_by, deleted_at | как в user |

Индексы: `idx_clients_curator` (curator_user_id) WHERE deleted_at IS NULL; `idx_clients_name` (name).

#### `client_roles`

Роли (тарифы) на заказчике. 1:N от clients.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| client_id | text | NOT NULL, FK clients.id ON DELETE RESTRICT |
| role_name | varchar(255) | NOT NULL |
| rate_type | `rate_type` ENUM (`daily|hourly|monthly`) | NOT NULL |
| rate | numeric(20,4) | NOT NULL CHECK (rate >= 0) |
| currency | varchar(3) | NOT NULL |
| created_at, updated_at, updated_by | как выше |

Индексы: `idx_client_roles_client_id` (client_id); UNIQUE `(client_id, role_name)`.

#### `projects`

Проект внутри заказчика.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| client_id | text | NOT NULL, FK clients.id ON DELETE RESTRICT |
| curator_user_id | text | NOT NULL, FK user.id ON DELETE RESTRICT |
| name | varchar(255) | NOT NULL |
| description | text | NULL |
| subprojects | jsonb | NULL (массив строк-имён подпроектов) |
| created_at, updated_at, updated_by, deleted_at | как выше |

Индексы: `idx_projects_client` (client_id) WHERE deleted_at IS NULL; `idx_projects_curator` (curator_user_id).

#### `developers`

Физлицо-разработчик (справочник). Soft-delete.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| name | varchar(255) | NOT NULL |
| created_at, updated_at, updated_by, deleted_at | как выше |

Индексы: GIN `(name gin_trgm_ops)` для поиска.

### 1.3. Assignments + Project Team

#### `assignments`

Назначение developer ↔ project (упрощённая модель, для CuratorView / FDView).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| project_id | text | NOT NULL, FK projects.id ON DELETE RESTRICT |
| dev_id | text | NOT NULL, FK developers.id ON DELETE RESTRICT |
| role | varchar(255) | NOT NULL |
| rate_type | `assignment_rate_type` ENUM (`monthly|hourly`) | NOT NULL |
| rate | numeric(20,4) | NOT NULL |
| rate_currency | varchar(3) | NOT NULL |
| payout_currency | varchar(3) | NOT NULL |
| contractor_id | text | NULL, FK contractors.id ON DELETE RESTRICT |
| performer_id | text | NULL, FK performers.id ON DELETE RESTRICT |
| created_at, updated_at, updated_by, deleted_at | как выше |

Индексы: UNIQUE `(dev_id, project_id, role)` WHERE deleted_at IS NULL (FR-NEW-12 / FR-CUR-SETUP-04); `idx_assignments_project` (project_id); `idx_assignments_dev` (dev_id).

#### `assignment_rate_history`

История ставок для `get_effective_assignment_rate` (точка сравнения — `YYYY-MM-01`).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| assignment_id | text | NOT NULL, FK assignments.id ON DELETE CASCADE |
| rate | numeric(20,4) | NOT NULL |
| rate_currency | varchar(3) | NOT NULL |
| effective_from | date | NOT NULL |
| changed_at | timestamptz | NOT NULL DEFAULT NOW() |
| changed_by | text | NULL, FK user.id ON DELETE SET NULL |

Индексы: `idx_arh_assignment_effective` (assignment_id, effective_from DESC).

#### `project_team_members`

Расширенная модель участника команды (с историей ставок, событиями, 1:1, доступами).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| project_id | text | NOT NULL, FK projects.id ON DELETE RESTRICT |
| dev_id | text | NOT NULL, FK developers.id ON DELETE RESTRICT |
| performer_id | text | NULL, FK performers.id ON DELETE RESTRICT |
| client_role_id | text | NULL, FK client_roles.id ON DELETE RESTRICT |
| curator_user_id | text | NOT NULL, FK user.id ON DELETE RESTRICT |
| start_date | date | NOT NULL |
| end_date | date | NULL |
| active | boolean | NOT NULL DEFAULT TRUE |
| rate | numeric(20,4) | NOT NULL |
| rate_type | `rate_type` ENUM | NOT NULL |
| rate_currency | varchar(3) | NOT NULL |
| rate_effective_from | date | NOT NULL |
| version | integer | NOT NULL DEFAULT 1 (для compound-guard) |
| created_at, updated_at, updated_by | как выше |

Индексы: `idx_ptm_project_active` (project_id, active); `idx_ptm_curator` (curator_user_id); `idx_ptm_dev` (dev_id).

#### `project_team_rate_history`

История ставок участника команды для `get_effective_member_rate` (точка сравнения — `YYYY-MM-15`).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| member_id | text | NOT NULL, FK project_team_members.id ON DELETE CASCADE |
| rate | numeric(20,4) | NOT NULL |
| rate_currency | varchar(3) | NOT NULL |
| rate_type | `rate_type` ENUM | NOT NULL |
| effective_from | date | NOT NULL |
| effective_to | date | NULL (NULL = открытый интервал) |
| changed_at | timestamptz | NOT NULL DEFAULT NOW() |
| changed_by | text | NULL, FK user.id ON DELETE SET NULL |

Индексы: `idx_ptrh_member_range` (member_id, effective_from, effective_to).

#### `project_team_system_access`

Системные доступы участника (Jira/Claude/Confluence/Zoom).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| member_id | text | NOT NULL, FK project_team_members.id ON DELETE CASCADE |
| system | `system_access` ENUM (`Jira|Claude|Confluence|Zoom`) | NOT NULL |
| granted_date | date | NOT NULL |
| revoked_date | date | NULL |

Индексы: `idx_ptsa_member` (member_id); UNIQUE `(member_id, system)` WHERE revoked_date IS NULL.

#### `project_team_notes`

1:1 заметки участника.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| member_id | text | NOT NULL, FK project_team_members.id ON DELETE CASCADE |
| date | date | NOT NULL |
| text | text | NOT NULL |
| created_at | timestamptz | NOT NULL DEFAULT NOW() |
| created_by | text | NOT NULL, FK user.id ON DELETE RESTRICT |

Индексы: `idx_ptn_member_date` (member_id, date DESC).

#### `project_team_events`

Лента событий участника (onboard/offboard/rate_change/note/access).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| member_id | text | NOT NULL, FK project_team_members.id ON DELETE CASCADE |
| date | date | NOT NULL |
| event_type | `event_type` ENUM (`onboard|offboard|rate_change|note|access`) | NOT NULL |
| text | text | NULL |
| created_at | timestamptz | NOT NULL DEFAULT NOW() |
| created_by | text | NULL, FK user.id ON DELETE SET NULL |

Индексы: `idx_pte_member_date` (member_id, date DESC); `idx_pte_event_type` (event_type).

### 1.4. Performers / Contractors

#### `performers`

ЮЛ исполнителя. Может одновременно иметь RU + US блоки (FACT-013).

| Поле | Тип | Ограничения / Описание |
|------|-----|------|
| id | text | PK |
| dev_id | text | NULL, FK developers.id ON DELETE RESTRICT |
| work_email | varchar(255) | NULL |
| **РФ-блок (без префикса):** | | |
| org_form | `org_form_ru_performer` ENUM (`Самозанятый|ИП|ООО|ФЛ`) | NULL (FINDING-006) |
| full_name | varchar(255) | NULL |
| phone | varchar(64) | NULL |
| email | varchar(255) | NULL |
| region, district, city, street | varchar | NULL |
| inn, kpp, ogrnip | varchar | NULL |
| rs, bank_name, bik, ks | varchar | NULL |
| emergency_name, emergency_relation, emergency_phone | varchar | NULL |
| **US-блок (частично без префикса; ТЗ §3.9 / Прил. D.17):** | | |
| us_org_form | `org_form_us_performer` ENUM (`LLC|Sole Proprietorship|INC|Other`) | NULL (FINDING-006) |
| org_name | varchar(255) | NULL |
| us_full_name | varchar(255) | NULL |
| reg_address, reg_body | text | NULL |
| reg_date | date | NULL |
| reg_number | varchar(64) | NULL |
| beneficiary | varchar(255) | NULL |
| us_bank_name | varchar(255) | NULL |
| swift, iban | varchar | NULL |
| us_phone, us_email | varchar | NULL |
| **Системные:** | | |
| edo_enabled | boolean | NOT NULL DEFAULT FALSE |
| version | integer | NOT NULL DEFAULT 1 |
| created_at, updated_at, updated_by, deleted_at | как выше |

Индексы: GIN `(full_name gin_trgm_ops)`; `idx_performers_dev` (dev_id); `idx_performers_work_email` (work_email).

#### `performer_personal_data_history`

Снимок 30 PERSONAL_DATA_FIELDS при изменении PII (FACT-011 / FR-DOC-PERF-05).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| performer_id | text | NOT NULL, FK performers.id ON DELETE CASCADE |
| saved_at | timestamptz | NOT NULL DEFAULT NOW() |
| saved_by | text | NULL, FK user.id ON DELETE SET NULL |
| snapshot | jsonb | NOT NULL (30 PERSONAL_DATA_FIELDS) |

Индексы: `idx_pdh_performer_saved` (performer_id, saved_at DESC).

#### `performer_contracts`

Договоры исполнителя с плательщиками.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| performer_id | text | NOT NULL, FK performers.id ON DELETE CASCADE |
| jurisdiction | `jurisdiction` ENUM (`RU|US`) | NOT NULL |
| contractor_id | text | NOT NULL, FK contractors.id ON DELETE RESTRICT |
| contract_exists | boolean | NOT NULL DEFAULT FALSE |
| template | varchar(255) | NULL |
| contract_date | date | NULL |

Индексы: `idx_pc_performer` (performer_id); UNIQUE `(performer_id, contractor_id, jurisdiction)`.

#### `contractors`

ЮЛ плательщика. Только одна юрисдикция (RU XOR US).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| jurisdiction | `jurisdiction` ENUM | NOT NULL |
| **Если jurisdiction='RU':** | | |
| org_form | `org_form_ru_contractor` ENUM (`ИП|ООО`) | NULL (FINDING-006) |
| company_name | varchar(255) | NULL |
| ru_phone, ru_email | varchar | NULL |
| ru_bank_account, ru_bank_bik, ru_bank_corr_account, ru_bank_name | varchar | NULL |
| ru_address | text | NULL |
| **Если jurisdiction='US':** | | |
| us_org_form | `org_form_us_contractor` ENUM (`LLC|INC|Other`) | NULL (FINDING-006) |
| us_company_name | varchar(255) | NULL |
| us_reg_authority | text | NULL |
| us_bank | varchar(255) | NULL |
| us_beneficiary | varchar(255) | NULL |
| us_swift, us_iban | varchar | NULL |
| us_full_name | varchar(255) | NULL |
| created_at, updated_at, updated_by, deleted_at | как выше |

CHECK constraint: `(jurisdiction='RU' AND us_company_name IS NULL) OR (jurisdiction='US' AND company_name IS NULL)`.
Индексы: GIN на оба `company_name` / `us_company_name`.

### 1.5. Monthly operations

#### `monthly_entries`

Месячные выплаты (заменяет `monthlyData["YYYY-MM_curatorId"].entries[]`).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| month | date | NOT NULL (первое число месяца, ED-008) |
| curator_user_id | text | NOT NULL, FK user.id ON DELETE RESTRICT |
| assignment_id | text | NOT NULL, FK assignments.id ON DELETE RESTRICT |
| worked | numeric(10,2) | NOT NULL DEFAULT 0 |
| payment_status | `payment_status` ENUM | NOT NULL DEFAULT `'not_ready'` (явно, TR-4) |
| deferred_to_month | date | NULL |
| adjustment | numeric(20,4) | NOT NULL DEFAULT 0 |
| comment | text | NULL |
| payment_date | date | NULL |
| performer_id | text | NULL, FK performers.id ON DELETE RESTRICT |
| version | integer | NOT NULL DEFAULT 1 |
| created_at, updated_at, updated_by | как выше |

Индексы: UNIQUE `(month, curator_user_id, assignment_id)` (FINDING-009); `idx_me_curator_month` (curator_user_id, month); `idx_me_dev_month` (через JOIN assignments); `idx_me_deferred_to_month` (deferred_to_month) WHERE deferred_to_month IS NOT NULL.

#### `timesheet_entries`

Таймшит проекта (заменяет `timesheets["YYYY-MM_projectId"]`).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| month | date | NOT NULL |
| project_id | text | NOT NULL, FK projects.id ON DELETE RESTRICT |
| team_member_id | text | NOT NULL, FK project_team_members.id ON DELETE RESTRICT |
| days | jsonb | NOT NULL DEFAULT '{}' (формат `{"1":8,"3":4,...}`) |
| version | integer | NOT NULL DEFAULT 1 |
| created_at, updated_at, updated_by | как выше |

Индексы: UNIQUE `(month, project_id, team_member_id)`; `idx_ts_project_month` (project_id, month).

#### `doc_tasks`

Задачи на закрывающие документы.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| month | date | NOT NULL |
| curator_user_id | text | NOT NULL, FK user.id ON DELETE RESTRICT |
| dev_id | text | NOT NULL, FK developers.id ON DELETE RESTRICT |
| task | text | NULL |
| doc_ready | `doc_task_ready` ENUM (`not_ready|ready`) | NOT NULL DEFAULT `'not_ready'` |
| status | `doc_task_status` ENUM (`pending|done`) | NOT NULL DEFAULT `'pending'` |
| edo_signed | boolean | NOT NULL DEFAULT FALSE |
| edo_signed_at | date | NULL |
| version | integer | NOT NULL DEFAULT 1 |
| created_at, updated_at, updated_by | как выше |

Индексы: UNIQUE `(month, curator_user_id, dev_id)`.

#### `payment_splits`

Разнесение выплаты разработчика.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| month | date | NOT NULL |
| dev_id | text | NOT NULL, FK developers.id ON DELETE RESTRICT |
| contractor_id | text | NOT NULL, FK contractors.id ON DELETE RESTRICT |
| performer_id | text | NOT NULL, FK performers.id ON DELETE RESTRICT |
| amount | numeric(20,4) | NOT NULL |
| currency | varchar(3) | NOT NULL |
| pay_date | date | NULL |
| status | `paymentsplit_status` ENUM (`not_ready|ready|payment_ready|paid`) | NOT NULL DEFAULT `'not_ready'` (FINDING-011: без `deferred`) |
| version | integer | NOT NULL DEFAULT 1 |
| created_at, updated_at, updated_by | как выше |

Индексы: `idx_ps_month_dev` (month, dev_id); `idx_ps_status` (status).

#### `rates`

Параметры месяца (workDays + last_auto_fetch).

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| month | date | NOT NULL UNIQUE |
| work_days | smallint | NOT NULL DEFAULT 0 |
| last_auto_fetch | timestamptz | NULL |
| created_at, updated_at, updated_by | как выше |

#### `rate_currencies`

Активные валюты месяца с курсами и спредами.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| rates_id | text | NOT NULL, FK rates.id ON DELETE CASCADE |
| currency_code | varchar(3) | NOT NULL |
| rate | numeric(20,6) | NOT NULL DEFAULT 0 |
| nominal | smallint | NOT NULL DEFAULT 1 |
| buy | numeric(8,4) | NOT NULL DEFAULT 0 (процент) |
| sell | numeric(8,4) | NOT NULL DEFAULT 0 |

Индексы: UNIQUE `(rates_id, currency_code)`.

#### `reimbursements`

Возмещения расходов.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| month | date | NOT NULL |
| curator_user_id | text | NOT NULL, FK user.id ON DELETE RESTRICT |
| dev_id | text | NULL, FK developers.id ON DELETE RESTRICT |
| project_id | text | NULL, FK projects.id ON DELETE RESTRICT |
| performer_id | text | NULL, FK performers.id ON DELETE RESTRICT |
| category | `reimb_category` ENUM (`flight|hotel|food|fuel|equipment|representation|other`) | NOT NULL |
| other_text | varchar(255) | NULL (заполняется при category=other) |
| amount | numeric(20,4) | NOT NULL CHECK (amount > 0) |
| currency | varchar(3) | NOT NULL |
| description | text | NULL |
| status | `reimbursement_status` ENUM (`pending|sent|approved|rejected|returned|paid`) | NOT NULL DEFAULT `'pending'` (без `ready` — TR-3 / FR-NEW-14) |
| desired_pay_date | date | NULL |
| charge_target | `charge_target` ENUM (`project|company`) | NULL |
| return_comment | text | NULL |
| created_by | text | NOT NULL, FK user.id ON DELETE RESTRICT |
| created_at | timestamptz | NOT NULL DEFAULT NOW() |
| approved_by | text | NULL, FK user.id ON DELETE SET NULL |
| approved_at | timestamptz | NULL (устанавливается явно при approve — TR-5) |
| version | integer | NOT NULL DEFAULT 1 |
| updated_at, updated_by | как выше |

Индексы: `idx_reimb_curator_month` (curator_user_id, month); `idx_reimb_project` (project_id); `idx_reimb_status` (status).

#### `notifications`

Append-only уведомления.

| Поле | Тип | Ограничения |
|------|-----|------|
| id | text | PK |
| type | varchar(64) | NOT NULL (например `edo_signed`, `reimbursement_returned`) |
| message | text | NOT NULL |
| for_role | `user_role` ENUM | NOT NULL |
| read_at | timestamptz | NULL |
| created_by | text | NULL, FK user.id ON DELETE SET NULL |
| created_at | timestamptz | NOT NULL DEFAULT NOW() |

Индексы: `idx_notif_role_unread` (for_role) WHERE read_at IS NULL.

### 1.6. Seed-справочники

#### `prod_calendar`

Производственный календарь РФ.

| Поле | Тип | Ограничения |
|------|-----|------|
| month | date | PK |
| work_days | smallint | NOT NULL |

#### `cbr_currencies`

Список валют ЦБ (52 кода).

| Поле | Тип | Ограничения |
|------|-----|------|
| code | varchar(3) | PK |
| name | varchar(255) | NOT NULL |

#### `last_work_days`

Последний рабочий день месяца — для CBR cron-логики.

| Поле | Тип | Ограничения |
|------|-----|------|
| month | date | PK |
| last_work_day | date | NOT NULL |

#### `reimb_categories`

Категории возмещений.

| Поле | Тип | Ограничения |
|------|-----|------|
| value | varchar(32) | PK |
| label | varchar(255) | NOT NULL |

#### `onboard_systems`

Системы доступов (`Jira|Claude|Confluence|Zoom`).

| Поле | Тип | Ограничения |
|------|-----|------|
| value | varchar(32) | PK |

### 1.7. ENUMы (Drizzle pgEnum / PostgreSQL CREATE TYPE)

- `user_role` = `curator | fd | docrole`
- `payment_status` = `not_ready | ready | deferred | payment_ready | paid`
- `paymentsplit_status` = `not_ready | ready | payment_ready | paid` (без `deferred` — FINDING-011)
- `reimbursement_status` = `pending | sent | approved | rejected | returned | paid`
- `doc_task_status` = `pending | done`
- `doc_task_ready` = `not_ready | ready`
- `jurisdiction` = `RU | US`
- `org_form_ru_performer` = `Самозанятый | ИП | ООО | ФЛ` (FINDING-006)
- `org_form_us_performer` = `LLC | Sole Proprietorship | INC | Other` (FINDING-006)
- `org_form_ru_contractor` = `ИП | ООО` (FINDING-006; без Самозанятый/ФЛ)
- `org_form_us_contractor` = `LLC | INC | Other` (FINDING-006)
- `rate_type` = `daily | hourly | monthly`
- `assignment_rate_type` = `monthly | hourly`
- `event_type` = `onboard | offboard | rate_change | note | access`
- `system_access` = `Jira | Claude | Confluence | Zoom`
- `reimb_category` = `flight | hotel | food | fuel | equipment | representation | other`
- `charge_target` = `project | company`

## 2. Связи

### Текстовая FK-карта

- `user` 1—N `clients` (через `clients.curator_user_id`)
- `user` 1—N `projects` (через `projects.curator_user_id`)
- `user` 1—N `project_team_members` (через `curator_user_id`)
- `user` 1—N `assignments`, `monthly_entries`, `reimbursements`, `doc_tasks` (audit FK + ownership)
- `user` 1—N `user_invites` (через `invited_by`)
- Better Auth: `user` 1—N `session` / `account` / `verification` (сессии, учётные данные, токены подтверждения/сброса)
- `clients` 1—N `client_roles`
- `clients` 1—N `projects`
- `projects` 1—N `assignments`
- `projects` 1—N `project_team_members`
- `projects` 1—N `timesheet_entries`
- `developers` 1—N `assignments`
- `developers` 1—N `project_team_members`
- `developers` 1—N `monthly_entries` (через JOIN assignments)
- `developers` 1—N `payment_splits`
- `developers` 1—N `doc_tasks`
- `assignments` 1—N `assignment_rate_history`
- `assignments` 1—N `monthly_entries`
- `project_team_members` 1—N `project_team_rate_history`
- `project_team_members` 1—N `project_team_system_access`
- `project_team_members` 1—N `project_team_notes`
- `project_team_members` 1—N `project_team_events`
- `project_team_members` 1—N `timesheet_entries`
- `performers` 1—N `performer_personal_data_history`
- `performers` 1—N `performer_contracts`
- `performers` 1—N `monthly_entries` (через FK + JOIN)
- `performers` 1—N `payment_splits`
- `contractors` 1—N `performer_contracts`
- `contractors` 1—N `assignments`
- `contractors` 1—N `payment_splits`
- `rates` 1—N `rate_currencies`
- `client_roles` 1—N `project_team_members` (через `client_role_id`)

### ASCII ER-схема (упрощённая)

```
                          ┌──────────┐
                          │   user   │
                          └─┬─┬─┬─┬─┬┘
              ┌─────────────┘ │ │ │ └────────────────────┐
              │               │ │ │                      │
              ▼               │ │ │                      ▼
       ┌──────────┐           │ │ │            ┌─────────────────┐
       │ clients  │           │ │ │            │  user_invites   │
       └────┬──┬──┘           │ │ │            └─────────────────┘
            │  │              │ │ │            ┌─────────────────┐
            │  └─────────┐    │ │ │            │ verification    │
            ▼            ▼    │ │ │            └─────────────────┘
   ┌─────────────┐  ┌──────────┐  │
   │client_roles │  │ projects │◀─┘
   └──────┬──────┘  └────┬──┬──┘
          │              │  │
          │              │  │
          │              ▼  ▼
          │       ┌──────────────┐    ┌────────────┐
          └──────▶│ project_team │◀───│developers  │
                  │   _members   │    └──┬────┬────┘
                  └──┬─┬─┬─┬─────┘       │    │
                     │ │ │ │             │    │
       ┌─────────────┘ │ │ │             │    │
       │     ┌─────────┘ │ │             │    │
       │     │  ┌────────┘ │             │    │
       │     │  │  ┌───────┘             │    │
       ▼     ▼  ▼  ▼                     │    │
   ┌────┐ ┌────┐ ┌─────┐ ┌────┐          │    │
   │RH  │ │SA  │ │NOTES│ │EVT │          │    │
   └────┘ └────┘ └─────┘ └────┘          │    │
                                         ▼    ▼
                              ┌─────────────────┐
                              │   assignments   │
                              └──────┬─┬────────┘
                                     │ │
                                     │ └────────────┐
                                     ▼              ▼
                            ┌─────────────────┐  ┌──────────────────┐
                            │ assignment_rate │  │ monthly_entries  │
                            │     _history    │  │   (UNIQUE month, │
                            └─────────────────┘  │  curator, asg)   │
                                                 └────────┬─────────┘
                                                          │
                                                          ▼
                                                 ┌─────────────────┐
                                                 │  payment_splits │◀──┐
                                                 └─────────────────┘   │
                                                                       │
   ┌────────────┐          ┌─────────────────┐          ┌────────────┐ │
   │ contractors│◀─────────│performer_       │─────────▶│ performers │─┘
   │            │          │  contracts      │          └──────┬─────┘
   └────────────┘          └─────────────────┘                 │
                                                               ▼
                                                  ┌─────────────────────┐
                                                  │ performer_personal  │
                                                  │   _data_history     │
                                                  └─────────────────────┘

   ┌──────────────────┐       ┌─────────────────────┐
   │     rates        │──1:N──│  rate_currencies    │
   └──────────────────┘       └─────────────────────┘

   ┌──────────────────┐       ┌─────────────────────┐
   │ timesheet_entries│       │     doc_tasks       │
   │   (UNIQUE m,p,tm)│       │ (UNIQUE m,cur,dev)  │
   └──────────────────┘       └─────────────────────┘

   ┌────────────────┐
   │ reimbursements │
   └────────────────┘

   ┌────────────────┐
   │ notifications  │
   └────────────────┘

   Seed: prod_calendar | cbr_currencies | last_work_days |
         reimb_categories | onboard_systems
```

Cardinality по ключевым:
- `assignments` 1—N `monthly_entries` (один assignment даёт N месячных entries).
- `monthly_entries` логически 1—N `payment_splits` (через `(month, dev_id)`); FK не прямой, связь по composite ключу.
- `performers` N—M `contractors` через `performer_contracts`.

## 3. Инварианты

Бизнес-инварианты модели. Каждый — реализован либо CHECK-constraint, либо unique-index, либо явной проверкой в сервисном слое (с указанием механизма).

### 3.1. Уникальность

- **INV-1.** UNIQUE `(dev_id, project_id, role)` на `assignments` WHERE `deleted_at IS NULL` — защита от дубля назначения (FR-NEW-12 / FR-CUR-SETUP-04). Унreal-индекс.
- **INV-2.** UNIQUE `(month, curator_user_id, assignment_id)` на `monthly_entries` (FINDING-009) — одна запись на пару (куратор, назначение) в месяце.
- **INV-3.** UNIQUE `(month, project_id, team_member_id)` на `timesheet_entries` — один таймшит на участника в месяце-проекте.
- **INV-4.** UNIQUE `(month, curator_user_id, dev_id)` на `doc_tasks` — одна задача на закрывающие в месяце для пары (куратор, developer).
- **INV-5.** UNIQUE `(client_id, role_name)` на `client_roles` — уникальное имя роли в рамках заказчика.
- **INV-6.** UNIQUE `(performer_id, contractor_id, jurisdiction)` на `performer_contracts` — один договор на пару с учётом юрисдикции.
- **INV-7.** UNIQUE `(rates_id, currency_code)` на `rate_currencies`.
- **INV-8.** UNIQUE `(member_id, system) WHERE revoked_date IS NULL` на `project_team_system_access` — нельзя выдать один и тот же доступ дважды без revoke.

### 3.2. Юрисдикционные правила (FACT-012)

- **INV-9.** При сохранении `payment_splits`: если performer имеет только RU-блок (US-блок пустой) И contractor `jurisdiction='RU'` → `currency = 'RUB'` обязательно. Иначе 422.
- **INV-10.** При сохранении `payment_splits`: если performer имеет только US-блок (RU-блок пустой) И contractor `jurisdiction='US'` → `currency ≠ 'RUB'` обязательно. Иначе 422.
- **INV-11.** При сохранении `payment_splits`: смешанные пары (performer имеет оба блока / contractor mismatch) — разрешены все активные валюты месяца.
- **INV-12.** При сохранении `payment_splits`: должен существовать `performer_contracts` с этим `contractor_id`, `contract_exists = true` и `jurisdiction` соответствующей юрисдикции contractor'а. Иначе 422.
- **INV-13.** `contractors`: jurisdiction RU XOR US. CHECK constraint: `(jurisdiction='RU' AND us_company_name IS NULL) OR (jurisdiction='US' AND company_name IS NULL)`.

### 3.3. Статусные workflow

- **INV-14.** `payment_status` смена через compound-guard (FINDING-010): `UPDATE monthly_entries SET payment_status=$new, version=version+1, updated_at=NOW(), updated_by=$user WHERE id=$id AND payment_status=$expected_from AND version=$version`. На mismatch — 409.
- **INV-15.** FD_TRANSITIONS таблица переходов (валидация в сервисном слое):
  - `ready → {payment_ready, deferred}`
  - `deferred → {ready, payment_ready}`
  - `payment_ready → {ready, paid}`
  - `paid → payment_ready` (откат)
  - `not_ready` — куратор только в `ready` (при `is_rates_ready`); ФД не меняет.
- **INV-16.** Куратор-переходы: `not_ready ↔ ready` (при `is_rates_ready=true`), `not_ready/ready → deferred` (через 🕐).
- **INV-17.** `paymentsplit_status` НЕ имеет значения `deferred` (FINDING-011). Попытка установить → 422.
- **INV-18.** Сброс сплитов (`DELETE /payments/{dev}/splits`) запрещён, если хотя бы один split в `payment_ready` или `paid` (lockedForReset / FACT-018).
- **INV-19.** `POST /payments/{entry}/defer` запрещён, если для пары `(month, dev_id)` существуют `payment_splits` в `payment_ready` или `paid` (FINDING-011 cross-validation). Сообщение: «Нельзя отложить выплату при существующих готовых сплитах».
- **INV-20.** `POST /payments/{dev}/splits` запрещён, если соответствующий `monthly_entries` в статусе `not_ready` или `deferred` (FINDING-011).
- **INV-21.** `reimbursement_status` не имеет значения `ready` (TR-3 / FR-NEW-14). ENUM явно не содержит.
- **INV-22.** `reimbursements.approved_at` устанавливается явно `NOW()` при переходе в `approved` (TR-5; фикс CONFLICT-004 ТЗ).

### 3.4. Pre-condition guards

- **INV-23.** `is_rates_ready(assignment, month)` = TRUE только если `rates[month].work_days > 0` И для каждой не-RUB валюты в (`rate_currency`, `payout_currency`) `EXISTS rate_currencies WITH rate > 0`. Куратор может перевести `not_ready → ready` только при TRUE.
- **INV-24.** Редактирование `monthly_entries.worked` / `adjustment` куратором заблокировано если `payment_status IN ('payment_ready', 'paid')` ИЛИ существует хотя бы один `payment_splits` для этой пары `(month, dev_id)` (FACT-018).
- **INV-25.** `get_blocked_reason(entry)` возвращает строковую причину для ФД-перехода (нет contractor_id / performer_id / ЭДО не подписано); ФД не может перейти в `payment_ready` / `paid` пока reason ≠ null.
- **INV-26.** `paid → payment_ready` (откат ФД) и `paid → docTask.status pending` — связи через сервисный слой, не FK.

### 3.5. Эффективная ставка (CONFLICT-001 — разрешено сохранением обеих)

- **INV-27.** `get_effective_assignment_rate(assignment, month)`: точка сравнения = `month` (YYYY-MM-01); возвращает запись из `assignment_rate_history` с максимальным `effective_from <= month_start`. Используется в `calc_payout` для `monthly_entries`.
- **INV-28.** `get_effective_member_rate(member, month)`: точка сравнения = `YYYY-MM-15` (середина); проверяется `effective_from <= month_mid AND (effective_to IS NULL OR effective_to >= month_mid)` в `project_team_rate_history`. Используется в таймшит-grid и ProjectsView.
- **INV-29.** Имена функций строго различаются; не объединяются в одну (FACT-020).

### 3.6. Финансовые формулы (FACT-019 / ED-017)

- **INV-30.** `calc_payout(asg, month, worked)`:
  - monthly: `(rate / work_days) * worked` в `rate_currency`;
  - hourly: `rate * worked` в `rate_currency`;
  - конвертация: `convert_currency(gross, rate_currency, payout_currency, currency_map)`;
  - округление: `round_payout(amount, currency)` — RUB до ближайших 10, остальные `round(half_up)` до целого.
- **INV-31.** `convert_currency(amount, from, to, map)`:
  - `FOO → RUB`: `amount * (rate / nominal - buy/100)`;
  - `RUB → FOO`: `amount / (rate / nominal + sell/100)`;
  - `FOO → BAR` через RUB.

### 3.7. Concurrency / Transactional invariants (FINDING-009, 010)

- **INV-32.** `syncToPayments` — одна транзакция; либо все строки обработаны, либо full rollback. `Idempotency-Key` обязателен; повторный вызов с тем же ключом возвращает тот же результат без повторного применения. `paid`-записи пропускаются. Response: `{ created, updated, skipped, errors[] }`. `SELECT ... FOR UPDATE` на все участвующие `monthly_entries`.
- **INV-33.** Cross-aggregate переходы (например `monthly_entries → deferred` при существующих `payment_splits`) выполняются как: `BEGIN; SELECT ... FOR UPDATE all relevant rows; check invariants INV-19/20; UPDATE; COMMIT`.
- **INV-34.** Rate change в `project_team_members` — single transaction с `FOR UPDATE` на родительской строке member: UPDATE rate + INSERT в `project_team_rate_history` + INSERT в `project_team_events` с типом `rate_change`.

### 3.8. Soft-delete + FK ownership (FINDING-020)

- **INV-35.** `user.deleted_at` (soft) + `is_active` (disable). Все FK на `user.id` — `ON DELETE RESTRICT` (NO CASCADE).
- **INV-36.** Удаление куратора с активными `monthly_entries` / `assignments` / `clients.curator_user_id` → 422; нужно сначала переназначить или soft-delete.
- **INV-37.** Soft-delete master-сущностей (`user`, `developers`, `performers`, `contractors`, `clients`, `projects`, `assignments`, `project_team_members`) — `deleted_at` NULL отделяет активные от удалённых. Запросы для активных: `WHERE deleted_at IS NULL`.
- **INV-38.** Hard delete для транзакционных: `monthly_entries`, `payment_splits`, `reimbursements` (только в `pending`), `notifications` после прочтения + 30 дней retention.

### 3.9. Производственный календарь и валюты

- **INV-39.** `rates[month].work_days` — основной источник; fallback на `prod_calendar[month].work_days`; если и там нет — UI показывает «задайте в Параметрах ФД» (FR-TS-02).
- **INV-40.** `work_hours = work_days * 8`.
- **INV-41.** Все денежные суммы — `numeric(20,4)`; курсы — `numeric(20,6)`; спред — `numeric(8,4)` (проценты).

### 3.10. PII и история

- **INV-42.** Снимок в `performer_personal_data_history` создаётся автоматически (сервисный слой) при изменении любого из 30 PERSONAL_DATA_FIELDS у `performers` (FACT-011 / FR-DOC-PERF-05).
- **INV-43.** `personal_data_history.snapshot` (jsonb) содержит все 30 полей в одном объекте, не diff.

### 3.11. Notifications

- **INV-44.** `notifications` фильтруются по `for_role` — пользователь видит только записи своей роли.
- **INV-45.** Триггерные события (autocreate): `edo_signed` (→ fd), `reimbursement_returned` (→ curator-создатель), `payment_paid` (→ curator), `invite` (→ новый user), `password_reset` (→ user). Для email-релевантных событий — фоновая задача воркера на отправку через Resend.

### 3.12. Auth / Сессии (Better Auth)

- **INV-46.** `user_invites.token_hash` — sha256 от одноразового токена; токен в чистом виде не хранится.
- **INV-47.** Сброс пароля — встроенный flow Better Auth (токены в таблице `verification`), TTL ~30 минут; прикладная таблица `password_resets` не используется.
- **INV-48.** Сессии Better Auth: серверная сессия в HttpOnly cookie (таблица `session`), продление/ротация — средствами Better Auth; на logout/disable сессия инвалидируется (удаляется) в БД. Redis-blacklist не используется.
- **INV-49.** Failed login attempts: rate-limit на уровне приложения (10/min/IP); при превышении — 15-минутный block для IP. Без Redis.

### 3.13. Маршрутизация выплат (FACT-006)

- **INV-50.** `monthly_entries.curator_user_id` устанавливается из `project_team_members.curator_user_id` (куратор-участник), не из `projects.curator_user_id`. Это позволяет нескольким кураторам вести одного developer'а в одном проекте; каждый видит только свои `monthly_entries`.
