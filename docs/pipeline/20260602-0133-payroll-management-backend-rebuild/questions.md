# Business questions & answers

_Phase 3 — questions routed to the user via ask_user._

## G-01 — Модель доступа куратора (assignments visibility vs payment routing) — ASKED USER

**Конфликт:** rbac §2.3 скоупит видимость `assignments` куратора по `projects.curator_user_id`
(куратор-владелец проекта), а data-model INV-50/FACT-006 маршрутизирует `monthly_entries` по
`project_team_members.curator_user_id` (куратор-участник).

**Ответ пользователя:** **Куратор-участник (participant-curator model).**
- `monthly_entries` / `doc_tasks` / `reimbursements` скоупятся по СВОЕМУ `curator_user_id`,
  который берётся из `project_team_members.curator_user_id` (INV-50). Каждый куратор правит
  только свой бакет выплат.
- `assignments` (как `clients` / `projects` / `project_team_members` / `timesheet_entries`)
  **видны всем кураторам** — для взаимозаменяемости. Создание/редактирование назначений
  доступно любому куратору (модуль «Настройка» — общий, по аналогии с «Проектами»).
- Это полностью поддерживает сценарий BRD §1: несколько кураторов параллельно ведут одного
  разработчика.
- **Применение:** service-layer auto-filter для `monthly_entries`/`doc_tasks`/`reimbursements`
  = `WHERE curator_user_id = self.id`; для `assignments`/`clients`/`projects`/teams/timesheets =
  без curator-фильтра (все). FD/DocRole видят всё в рамках своих модулей.

## Doc-derived resolutions (extractor пометил как business, но авторитетные доки дают прямой ответ — решено оркестратором без эскалации пользователю)

### G-02 — Куратор `defer` в permission-матрице
rbac §2.4 **явно** разрешает: «Куратор может отложить выплату (`POST /payments/{entry}/defer`)
только если нет сплитов в `payment_ready`/`paid` (INV-19)». UR-17 описывает кнопку 🕐.
**Решение:** `defer` / `un-defer` — разрешённый куратору переход на ЕГО выплатах. Добавить явную
строку в матрицу: Выплаты-defer = curator R/W (свои), fd R/W (все). §2.1 просто не содержала
отдельной строки — это пропуск таблицы, не запрет.

### G-03 — Граница доступа DocRole к `/doc-tasks`
rbac §2.1 две раздельные строки: «задачи куратора (`/doc-tasks` куратор)» → DocRole = **R
(audit, все)**; «формирование (`/doc-tasks/{key}/form-docs`, `/sign-edo`)» → DocRole = **R/W**.
**Решение:** DocRole имеет read-only на curator-task view (`task`/`doc_ready`) и R/W только на
endpoint'ах `form-docs` + `sign-edo`. Куратор пишет `task`/`doc_ready`; DocRole — `status=done`
+ `edo_signed`.

### G-04 — Предикат «активные записи» для `DELETE /users/{id}` (422)
UR-3: «при существующих `monthly_entries` с его `curator_user_id` → 422». INV-36: «удаление
куратора с активными `monthly_entries` / `assignments` / `clients.curator_user_id` → 422».
**Решение:** блокировать hard-delete (422) если на пользователя ссылаются как `curator_user_id`
в любой из: `monthly_entries`, `clients`, `projects`, `project_team_members`. Иначе — предложить
soft-delete (`deleted_at`, `is_active=false`). NO CASCADE (INV-35) делает это обязательным.

### G-05 — Роли инвайта и уникальность FD
UR-2: «ФД заполняет форму `POST /auth/invite` с email и ролью (`curator|fd|docrole`)».
**Решение:** FD может пригласить любую из трёх ролей, включая ещё одного `fd`. Ограничения
«единственный FD» в доках нет — несколько FD разрешено (FD = super-admin, MVP).

### G-06 — Мульти-роль vs `for_role`
data-model: `user.role` — единственное значение ENUM (NOT NULL, не массив).
**Решение (инвариант):** **ровно одна роль на пользователя.** `notifications.for_role` фильтрует
по этой единственной роли. Никаких мульти-ролей в MVP.

### G-18 — Обязательность `charge_target`
UR-25: «Когда ФД нажимает «Утвердить» → `approved` с **обязательным** `charge_target`».
**Решение:** `charge_target` (`project|company`) обязателен при переходе reimbursement в
`approved` (валидация 422 если не задан). В остальных статусах — nullable; доступен ФД во всех
статусах кроме `rejected` (UR-25).
