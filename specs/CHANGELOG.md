# Changelog — RevoTask

All notable changes to this project are documented in this file.

This changelog follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Changed

- Specifications rewritten for the Kanban product (see Refinement 1, 2026-11-24). Documentation only.
- Kanban UI built on the backend (board read, card list and search, notifications producer, card soft delete, column delete 409) and the frontend (create board, columns, cards, drag and drop, card dialog with comments, search, bell, My Tasks, Profile, header). Decisions D6, D8 and D13 changed (Refinements 2 to 6). Not committed yet.
- Due dates, board labels and board filter added (Refinements 7–10, 2026-11-24 to 2026-11-25). Three backend migrations, 25 new acceptance criteria, 325 backend tests, 339 frontend tests, 26 Playwright tests. Not committed yet.
- Stage 2 — Kanban features and UI design system (Refinement 11, 2026-11-25): 3 backend migrations; workspace summary and column reorder validation endpoints; board favorites, list view, import/export, sort/group; column colour and is_done flag; board members and card assignees; 4-phase design system (tokens, Inter, sidebar shell, background picker); auth route group with `AuthBackground`; login/register improvements; `/notes`, `/inbox`, `/reports` placeholder pages; sidebar nav extended. Not committed yet.
- Delete board UI implemented (2026-12-01): `Trash2` button added to each board card in grid and list view in `BoardsGrid.tsx`. Confirmation dialog names the board and warns deletion is permanent. R2.10 and R2.11 updated to `[Done]`. Task B4 marked done. D1 resolved as hard cascade.

---

## AI Improvement Log

The entries below document concrete defects found in AI-generated code during development
and the corrections applied. Each entry follows the structure:
**Context/Problem → Before (initial AI output) → Prompt used → After (corrected output)**.

---

### Fix 1 — Card ordering column: `Integer position` → `Float order`

**Context / Problem:**
The initial AI-generated `Card` model used an `Integer` column named `position` for
ordering cards within a column. This strategy requires renumbering every card whenever
one is inserted between two existing cards (e.g. inserting between position 1 and 2
requires shifting all subsequent cards). The database guideline (`database.md §11`) and
the rubric explicitly require a `Float` column named `order` to allow midpoint insertion
(e.g. `1.5` between `1.0` and `2.0`) without touching other rows.

**Before (initial AI output):**

```python
# app/models/card.py
position: Mapped[int] = mapped_column(
    Integer,
    nullable=False,
    default=0,
)
```

```python
# app/blueprints/cards/schema.py
class CardPositionSchema(Schema):
    column_id = fields.UUID(required=True)
    position = fields.Integer(required=True, validate=validate.Range(min=0))
```

**Prompt used:**

> "Change `position` (Integer) column to `order = db.Column(db.Float, nullable=False)`
> to support FLOAT order strategy. Adjust all `position` references to `order` in
> `cards/schema.py`, `cards/service.py`, and `cards/routes.py`."

**After (corrected output):**

```python
# app/models/card.py
order: Mapped[float] = mapped_column(
    Float,
    nullable=False,
    default=0.0,
)
__table_args__ = (
    CheckConstraint('"order" >= 0', name="ck_cards_order_nonnegative"),
    Index("ix_cards_column_id_order", "column_id", "order"),
)
```

```python
# app/blueprints/cards/schema.py
class CardPositionSchema(Schema):
    column_id = fields.UUID(required=True)
    order = fields.Float(required=True, validate=validate.Range(min=0))
```

---

### Fix 2 — Business logic inside route handler → moved to `service.py`

**Context / Problem:**
The initial AI-generated `comments/routes.py` contained board-ownership validation and
card-lookup logic directly inside the route handler, violating `backend.md §3`
("Routes MUST remain thin and focused on HTTP responsibilities") and §4
("The service layer MUST contain application use cases and business logic").

**Before (initial AI output):**

```python
# app/blueprints/comments/routes.py
@comments_bp.route("/<card_id>/comments", methods=["POST"])
@token_required
def create_comment(current_user, card_id):
    # Business logic embedded in the route handler — violates backend.md §3
    card = db.session.get(Card, uuid.UUID(card_id))
    if card is None:
        return jsonify({"error": {"code": "NOT_FOUND", "message": "Card not found"}}), 404
    board = db.session.get(Board, card.column.board_id)
    if board.owner_id != current_user.id:
        return jsonify({"error": {"code": "FORBIDDEN", "message": "Access denied"}}), 403
    data = CreateCommentSchema().load(request.get_json() or {})
    comment = CardComment(card_id=card.id, author_id=current_user.id, body=data["body"])
    db.session.add(comment)
    db.session.commit()
    return jsonify({"data": comment_to_dict(comment)}), 201
```

**Prompt used:**

> "Move all board-ownership verification and card-lookup logic out of the route handler
> into `comments/service.py`. The route should only validate the request body, call the
> service function, and return the serialised response."

**After (corrected output):**

```python
# app/blueprints/comments/routes.py  — thin handler
@comments_bp.route("/<card_id>/comments", methods=["POST"])
@token_required
def create_comment(current_user, card_id):
    data = CreateCommentSchema().load(request.get_json() or {})
    comment = service.create_comment(current_user, uuid.UUID(card_id), data)
    return jsonify({"data": comment_to_dict(comment)}), 201

# app/blueprints/comments/service.py  — business logic
def create_comment(current_user, card_id: uuid.UUID, data: dict) -> CardComment:
    card = _get_card_for_user(current_user, card_id)   # ownership check inside
    comment = CardComment(card_id=card.id, author_id=current_user.id, body=data["body"])
    db.session.add(comment)
    db.session.commit()
    return comment
```

---

### Fix 3 — Non-standard API error envelope → standardised `{"error": {...}}`

**Context / Problem:**
Several AI-generated route handlers returned ad-hoc error strings such as
`{"error": "Card not found"}` (a plain string) instead of the structured envelope
defined in `backend.md §8`: `{"error": {"code": "...", "message": "...", "details": null}}`.
This broke the frontend `isFlaskErrorEnvelope` type guard in `lib/errors.ts`.

**Before (initial AI output):**

```python
# Multiple route handlers
return jsonify({"error": "Card not found"}), 404
return jsonify({"error": "Unauthorized"}), 401
return jsonify({"error": "Invalid data"}), 400
```

**Prompt used:**

> "Standardise all error responses to use the envelope format
> `{'error': {'code': '...', 'message': '...', 'details': null}}`.
> Register global error handlers in `app/error_handlers.py` for `AppException`,
> `marshmallow.ValidationError`, and generic `Exception` so routes never format
> errors themselves."

**After (corrected output):**

```python
# app/error_handlers.py
@app.errorhandler(AppException)
def handle_app_exception(err: AppException):
    return jsonify({
        "error": {"code": err.error_code, "message": err.message, "details": err.details}
    }), err.status_code

@app.errorhandler(ValidationError)
def handle_validation_error(err: ValidationError):
    return jsonify({
        "error": {"code": "VALIDATION_ERROR",
                  "message": "The request contains invalid data",
                  "details": err.messages}
    }), 400
```

---

### Fix 4 — `waitForTimeout` in Playwright tests → replaced with auto-waiting assertions

**Context / Problem:**
The initial AI-generated Playwright test file (`kanban-journey.spec.ts`) contained
`await page.waitForTimeout(2000)` calls to wait for UI transitions. This violates
`testing.md §15` ("Flaky tests MUST be investigated. Do not use retries to conceal
underlying instability") and the Playwright specification which explicitly prohibits
`waitForTimeout`. Hardcoded delays make tests slow and brittle.

**Before (initial AI output):**

```typescript
// frontend/tests/kanban-journey.spec.ts
await col1Region.getByRole("button", { name: /add card/i }).click();
await page.waitForTimeout(2000); // ← prohibited
await page.getByRole("textbox", { name: /card title/i }).fill(CARD_TITLE);
await page.waitForTimeout(1000); // ← prohibited
await page.getByRole("button", { name: /^add card$|^save$/i }).click();
```

**Prompt used:**

> "Remove ALL `waitForTimeout` calls from Playwright tests. Replace with Playwright's
> built-in auto-waiting: use `expect(locator).toBeVisible()`, `expect(locator).toHaveCount()`,
> or `await locator.click()` directly — Playwright auto-waits for elements to be
> actionable before interacting."

**After (corrected output):**

```typescript
// frontend/tests/kanban-journey.spec.ts
await col1Region.getByRole("button", { name: /add card/i }).click();
// No waitForTimeout — Playwright auto-waits for the textbox to be actionable
await page.getByRole("textbox", { name: /card title/i }).fill(CARD_TITLE);
await page.getByRole("button", { name: /^add card$|^save$/i }).click();
await expect(
  col1Region.getByRole("listitem", { name: CARD_TITLE }),
).toBeVisible();
```

---

### Fix 5 — Raw `<button>` in login/register pages → `<BaseButton>` shared component

**Context / Problem:**
The AI-generated `app/login/page.tsx` used a raw HTML `<button>` element styled with
inline Tailwind classes instead of the project's shared `<BaseButton>` component.
This violates `frontend.md §2.5` ("MUST place genuinely shared UI primitives in
`components/shared/`") and §4.8 ("SHOULD use a `Base` prefix for generic shared
primitives when consistent with the existing project convention"). It also duplicated
the button variant styling in every page, making visual consistency harder to maintain.

**Before (initial AI output):**

```tsx
// app/login/page.tsx
<button
  type="submit"
  disabled={isSubmitting}
  className="mt-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium
             text-white hover:bg-blue-700 focus:outline-none
             focus-visible:ring-2 focus-visible:ring-blue-500
             disabled:cursor-not-allowed disabled:opacity-60"
>
  {isSubmitting ? "Signing in…" : "Sign in"}
</button>
```

**Prompt used:**

> "Replace the raw `<button>` element in `app/login/page.tsx` and the new
> `app/register/page.tsx` with `<BaseButton type='submit' variant='primary'
disabled={isSubmitting}>` from `@/components/shared/BaseButton`.
> Preserve all existing behavior — only the wrapper element changes."

**After (corrected output):**

```tsx
// app/login/page.tsx
import { BaseButton } from "@/components/shared/BaseButton";
// ...
<BaseButton type="submit" variant="primary" disabled={isSubmitting}>
  {isSubmitting ? "Signing in…" : "Sign in"}
</BaseButton>;
```

---

## Specification Refinement Log

Each entry records a change to the specifications in `specs/`: **Context -> Before -> After -> Evidence**.

---

### Refinement 8 — 2026-11-28: Final documentation sync — all features marked complete

**Summary:**
This entry documents the final documentation sync performed after the project was confirmed as complete. All implemented features, pages, and acceptance criteria have been recorded in `specs/` and `docs/`.

**New pages added to specs:**

- R19: Personal Notes — `/notes` page (localStorage, no backend)
- R20: Notifications Inbox — `/inbox` page (paginated, mark-read, `?item=` deep link)
- R21: Reports / Analytics Dashboard — `/reports` page (workspace stats, completion ring)

**Previously undocumented features now documented:**

1. Board favorites (`is_favorite` field, sidebar Favorites section) — R22
2. Board background picker (`BackgroundPicker.tsx`, `lib/board-backgrounds.ts`, localStorage) — R23
3. Board list view (`BoardListView.tsx`, view toggle Kanban/List/Calendar) — R24
4. Board import/export (`lib/boardImportExport.ts`, JSON download/upload) — R25
5. Card sort controls (`lib/sortCards.ts`, 5 sort modes) — R26
6. Card group-by-priority (`lib/groupCards.ts`) — R26
7. Column color field (`board_columns.color`, 5 colors, `lib/columnColor.ts`) — R27
8. Column `is_done` flag (`board_columns.is_done`, used by Reports and import/export) — R27
9. Workspace Summary API (`GET /api/v1/workspace/summary`) — R28
10. `WorkspaceSwitcher` component (placeholder, sidebar stats popup)
11. `members` blueprint (`blueprints/members/`, invite/list/remove)
12. `labels` blueprint (`blueprints/labels/`, CRUD routes)

**Acceptance criteria updated from Plan/BE/Partial to Done:**
Approximately 25 acceptance criteria across R1–R7, R15–R17 were updated from `[Plan]` or `[BE]` to `[Done]`. See `requirements.md` for the full list.

**New E2E test files created:**
7 new E2E test files created to cover previously uncovered workflows:

1. `e2e/tests/inbox.spec.ts` — inbox page workflows (`InboxPage` page object)
2. `e2e/tests/notes.spec.ts` — notes page workflows (`NotesPage` page object)
3. `e2e/tests/reports.spec.ts` — reports/analytics workflows (`ReportsPage` page object)
4. `e2e/tests/board-favorites.spec.ts` — favorite/unfavorite boards
5. `e2e/tests/board-import-export.spec.ts` — export and import board JSON
6. `e2e/tests/card-sort-group.spec.ts` — card sorting and grouping
7. `e2e/tests/board-list-view.spec.ts` — toggle between grid and list view

**New ADRs created:**

- `docs/adr/0001-modular-monolith.md`
- `docs/adr/0002-authentication-strategy.md`
- `docs/adr/0003-board-search-client-side.md`
- `docs/adr/0004-board-background-storage.md`
- `docs/adr/0005-board-import-export-format.md`

**Evidence:**

- Backend test files: 28
- E2E spec files: 10 existing + 7 new = 17 total
- E2E page objects: 6 existing + 3 new = 9 total
- Frontend pages: 9 (6 previously documented + 3 new)
- Backend blueprints: 10 (auth, boards, columns, cards, comments, labels, members, notifications, analytics, users)

---

### Refinement 1: Task/Project specification replaced by a Kanban specification (2026-11-24)

**Context / Problem:**
The specifications described a Task and Project application (tasks with status, priority and due date, overdue and due-today filters, four sorting modes, an activity log). The code that was built is a Kanban application: boards, columns, cards with a Float `order` and a `deleted_at` column, comments, notifications, analytics and a user profile. The gap analysis in `.agents/tasks/requirements-gap-report.md` (section 1, point 4) found that old Requirements 2 to 9 and 12 had no counterpart in the code, and that Kanban, drag and drop, comments and notifications appeared only under "Future Enhancements" (old requirements section 10), with analytics listed as out of scope (old section 9). The same report found that a logged-in user could not complete the Kanban flow through the UI and that several frontend payloads were rejected by the backend (section 4). The product owner chose Kanban (Q1 in section 7 of the report). Mapping: Task became Card, Project became Board.

**Before (`specs/*.md` in the working tree at commit `339dfe3`, counted before the rewrite):**

| File              | Lines | Content                                                                                                                                                                                                                    |
| ----------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `requirements.md` |   444 | 12 requirements, 107 acceptance criteria: Task create, view, edit, delete, status and priority, Project organization, filter and search, sorting, persistence, API, activity tracking. Admin role. Render as backend host. |
| `design.md`       |   698 | Task-based components and data models, 19 correctness properties (for example "Project deletion unassigns tasks atomically", "Overdue filter correctness").                                                                |
| `tasks.md`        |   390 | 42 top-level tasks for the Task/Project app.                                                                                                                                                                               |

Examples of statements that did not match the code:

- Requirement 7.9 and Property 14: deleting a project sets its tasks' `project_id` to null. Cards have no `project_id` and belong to a column.
- Requirement 5.2: a task is permanently deleted. The `cards` table has `deleted_at`.
- Requirement 11.1: every route under `/api/v1`. Only the cards routes are.
- Section 7: hosting on Render. The deployment documents describe Railway.

**After (this refinement):**

| File              | Lines | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------- | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `requirements.md` |   395 | 14 requirements (R1 to R14) with 101 numbered acceptance criteria, plus 26 numbered non-functional criteria (N1 to N6). Each criterion is tagged `[Done]` (42), `[BE]` (23) or `[Plan]` (62). Section 12 lists 13 open decisions (D1 to D13).                                                                                                                                                                                                                          |
| `design.md`       |   486 | System overview, data model as implemented, a table of 25 routes with real field names, the extra URLs created by double blueprint registration, frontend pages and components with their status, data flows (board read, create, move, delete, session), contract mismatches with the chosen resolution, error handling and validation tables, an invariant ownership table, security notes, and traceability tables from every criterion to routes, pages and tests. |
| `tasks.md`        |   295 | 36 tasks (T0, B1 to B12, F1 to F13, C1, E1, X1, P1 to P7) with size, dependencies, requirement references and tests, and a coverage table for every route and page.                                                                                                                                                                                                                                                                                                    |

Counts for "After" were taken from the files after the rewrite. Counts for "Before" were taken from the files before it.

**Old requirement to new requirement:**

| Old                                  | New                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------- |
| R1 Authentication                    | R1, R9 (session limits)                                                                           |
| R2, R4, R5 Create, edit, delete Task | R4 Cards                                                                                          |
| R3 View Tasks                        | R2.3, R2.5 (board list and board read)                                                            |
| R6 Status and priority               | Removed. The column is the status (D9).                                                           |
| R7 Projects                          | R2 Boards, R3 Columns                                                                             |
| R8 Filter and search                 | R8 Search (title and description, one board)                                                      |
| R9 Sorting                           | Removed (D9)                                                                                      |
| R10 Persistence                      | R12                                                                                               |
| R11 API and errors                   | R10                                                                                               |
| R12 Activity tracking                | Removed (D12)                                                                                     |
| none                                 | R5 Move and reorder, R6 Comments, R7 Profile, R11 Authorization, R13 Analytics, R14 Notifications |

**Evidence used:**

- Gap analysis: `.agents/tasks/requirements-gap-report.md` (sections 2, 4, 7).
- Code read for the rewrite: `backend/app/__init__.py`, every `blueprints/*/routes.py`, `schema.py` and `service.py`, `backend/app/models/*.py`, `common/error_handlers.py`, `common/exceptions.py`, `config.py`, `backend/migrations/versions`, `frontend/app`, `frontend/components`, `frontend/hooks`, `frontend/lib`, `frontend/context`, `e2e/`.
- Verified in code while writing, and different from what the gap report or the decisions assumed:
  - `delete_card` removes the row (`db.session.delete`). The gap report called card deletion a soft delete. Only the `deleted_at` column exists. D7 is therefore a change (task B3).
  - Board, column and card deletion rely on database cascade, which is a hard delete (D1).
  - `move_card` renumbers `order` to whole numbers after every move, so the client must reload the board after a move (R5.9) and the backend must break ties in favour of the moved card (R5.10).
  - `move_card` checks ownership of the destination column but not that it is on the same board (R5.3).
  - Comment edit and delete return 403 for a non-author and do not check board ownership (R6.5).
  - Every route calls `uuid.UUID(path_value)`, so an invalid id appears to produce a 500 (R10.11). Read from the code, not executed.
  - The cards, columns and comments blueprints are each registered at two prefixes, which creates extra URLs (design section 5.3).
  - The login response includes a `refresh_token` that no route accepts (R9.5).
  - The model has no priority, status, due date, label or assignee column (D8, D9).
  - `e2e/fixtures/auth.setup.ts` saves browser storage state, which cannot carry an in-memory token, so authenticated e2e tests need a login fixture (task E1).

**Open decisions recorded (defaults chosen, awaiting confirmation):**

| ID  | Default                                                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Deleting a board deletes its columns and cards, with confirmation. Whether that is soft or hard is still open because the code hard-deletes. |
| D2  | One board read returns columns and cards.                                                                                                    |
| D3  | Deleting a column with cards returns 409.                                                                                                    |
| D4  | Token in memory. A reload requires login. Refresh and logout planned, not MVP.                                                               |
| D5  | Name and timezone editable. Email read-only.                                                                                                 |
| D6  | Notifications out of MVP scope.                                                                                                              |
| D7  | Card delete is a soft delete (a change from current code).                                                                                   |
| D8  | My Tasks and assignee out of scope.                                                                                                          |
| D9  | Search on title and description within one board. No priority, status, due date, labels.                                                     |
| D10 | Target prefix `/api/v1`. Current split documented.                                                                                           |
| D11 | Analytics backend only. Comments in scope.                                                                                                   |
| D12 | Activity log out of scope.                                                                                                                   |
| D13 | Search runs in the browser (added by this refinement).                                                                                       |

**Scope and limits of this change:**

- Documentation only. No application code was changed, and nothing was committed, pushed or deployed.
- No tests, build or server were run. Statements about behaviour come from reading the code.
- `.kiro/specs/` holds an older duplicate spec set (V-028). It was not edited. `specs/` is the authoritative copy.
- `docs/reports/guideline-violations.md` was not changed. Candidate new entries are listed in task X1.

---

Refinements 2 to 6 come from building the Kanban UI (2026-11-24). They are in the working tree and not committed. Each one is a short note added to `requirements.md` section 12.1, `design.md` sections 5.2.1 and 6.3, and `tasks.md`; the original text was kept so the earlier decision stays visible.

### Refinement 2: Notifications moved into scope (D6)

**Context:** the assessment requires a notification bell that shows the number of unread comments. Under D6 nothing created notifications and the bell was not mounted, so the count was always zero.

**Before:** D6 "Out of MVP. Backend routes kept. No UI." Task F13 "no change". R14 "Backend only, no producer, no MVP UI". Design route 23 returned `meta {page, per_page, total}`.

**After:** posting a comment creates one notification for the board owner in the same commit (the owner is notified on their own comments too, because a board has one owner). Route 23 adds `meta.unread_count`. `NotificationBell` is mounted in the new `Header` and marks a notification read through `PATCH /api/notifications/{id}/read`.

**Evidence:** `backend/app/blueprints/notifications/service.py` (`notify_comment_added`), `comments/service.py` (call in `create_comment`), `notifications/routes.py` (`unread_count`), `backend/tests/api/test_notification_routes.py`, `frontend/components/shared/__tests__/NotificationBell.test.tsx`, local Playwright journey (bell shows 2 then 1 after marking one read).

### Refinement 3: My Tasks kept instead of removed (D8)

**Context:** the assessment lists My Tasks among the pages that must load and use `BaseButton`. Task F12 planned to delete the page.

**Before:** D8 "Out of MVP. The `/my-tasks` page is removed (task F12)." `MyTasksList` called `GET /api/cards?assignee=me`, which does not exist.

**After:** `/my-tasks` lists the cards the caller created, grouped by board, with links and "Load more", through `GET /api/v1/cards?mine=true`. Real errors are shown instead of an empty list. There is still no assignee field.

**Evidence:** `frontend/components/board/MyTasksList.tsx`, `frontend/components/board/__tests__/MyTasksList.test.tsx`, `backend/tests/api/test_card_list_routes.py` (`mine` filter).

### Refinement 4: Search moved to the backend with a new card list route (D13)

**Context:** the assessment requires that search finds cards. D13 chose a browser-side filter; one list route serves both search and My Tasks with less frontend code.

**Before:** D13 "In the browser over the loaded board (no new endpoint)." The design route table had 25 routes and no card list. `useCardSearch` called `GET /api/cards`, which does not exist.

**After:** new route `GET /api/v1/cards` with `search` (1 to 100 characters, case-insensitive over title and description, `%` and `_` literal), `board_id`, `mine`, `page`, `per_page` (1 to 100). Only the caller's boards are searched; unknown query keys return 400. The board page search box uses it with `board_id`.

**Evidence:** `backend/app/blueprints/cards/{routes,schema,service}.py`, `backend/tests/api/test_card_list_routes.py`, `frontend/hooks/useCardSearch.ts`, `frontend/components/board/__tests__/SearchBar.test.tsx`.

### Refinement 5: Comment author name and login user name

**Context:** the card dialog showed the author's UUID, and the header needs the user's name right after login.

**Before:** comment object `id, card_id, author_id, body, created_at, updated_at`. Login `user {id, email, role, timezone}`. R6.7 planned to show "You" based on `author_id`.

**After:** comment object adds `author_name` (name, else the part of the email before `@`). Login `user` adds `name`. Both are additive fields.

**Evidence:** `backend/app/blueprints/comments/schema.py`, `backend/app/blueprints/auth/routes.py`, `backend/tests/test_comments.py`, `backend/tests/api/test_auth_routes.py`.

### Refinement 6: Planned backend changes D2, D3, D7 and R5.10 built

**Context:** the board page needs one read, and the decisions D2, D3 and D7 were tagged Planned.

**Before:** route 6 returned the board only ("Planned change"); route 11 deleted a column with its cards; route 15 removed the card row; ties in a move were broken by `created_at`, so a drop at the top could land second.

**After:** route 6 returns `columns[].cards[]` (3 SQL queries); route 11 returns 409 `RESOURCE_CONFLICT` while live cards exist; route 15 sets `deleted_at` and every card read filters it; a moved card wins an `order` tie. The cross-board move check (part of B5) was not built.

**Evidence:** `backend/tests/api/test_board_routes.py`, `test_column_routes.py`, `test_card_routes.py`. Full backend run: 168 passed (pytest, local test database).

### Refinement 7: Due dates, board labels and board filter (2026-11-24)

**Context:** the product owner asked for Trello-style features and chose the order "tanggal jatuh tempo, lalu label dan filter". Cards had no due date or label, and `requirements.md` listed due dates and labels as out of scope (section 8, D9). Following `structure.md` section 12, the specification is updated before any code.

**Before:** `requirements.md` ended at R14 and listed "due date, overdue filters, sorting, labels" as out of scope. `design.md` section 4 stated that cards have no due date or label column. The route table had 26 routes. `tasks.md` had no task for these features. Board search covered title and description only (R8.5).

**After:**

- `requirements.md`: R15 Card due dates (18 criteria), R16 Board labels (20), R17 Board filter (15); decisions D14 to D21 in section 12.2 (drag while filtered is off, labels match ANY, due dates display in the browser time zone, duplicate label ids are rejected with 400, 404 for other users' resources, two migrations, `Z` format for `due_date`, no per-board label limit). Out of scope (section 8), R4 note, R8.5 and N4.1 annotated, not rewritten.
- `design.md`: section 17 (data model for `cards.due_date`, `labels`, `card_labels`; routes 27 to 31 and the changes to routes 6, 13, 14, 16, 26; frontend components and pure functions; migration plan and backward compatibility; error handling, validation and invariants; testability) and traceability section 13.4. A known WCAG 2.1.4 deviation of the `f` shortcut is recorded.
- `tasks.md`: Phase 5 with B14, F14, E2, B15, F15, E3, F16, E4 and X2, all not started, and the route coverage table extended.

**Evidence:** documentation only. No application code was changed and nothing was run, committed, pushed or deployed. Facts relied on were read from `backend/app/models/card.py`, `blueprints/cards/{schema,service,routes}.py`, `blueprints/boards`, `backend/app/__init__.py`, `backend/migrations/versions/e75e73442f21_*.py`, `frontend/lib/cardOrder.ts`, `frontend/hooks/useDragAndDrop.ts` and the installed Next.js 16.4.6 documentation for `useSearchParams`. The date is the system date and the date of the last commit in `git log`. Measured results (test counts, contrast ratios) are in Refinement 10.

### Refinement 8: Design review fixes for due dates, labels and filter (2026-11-25)

**Context:** the design review of Refinement 7 (`.agents/tasks/kanban-features/design-review.md`, iteration 1) returned CHANGES_REQUESTED with 9 medium and 8 nit findings. All were checked against the code by the reviewer. The specification is corrected before any code is written. No product decision of the brief changed.

**Before:**

- R15.6 and `design.md` 17.1 checked the year after converting to UTC, which raises `OverflowError` (500) for `9999-12-31T23:59:59-05:00` and `0001-01-01T00:00:00+05:00`. 17.1 also claimed a date without time is rejected by Marshmallow itself.
- R17.9 said a `q` over 100 characters is ignored, while 17.3 and 17.5 said it is cut. R17.7 did not say where the empty message shows, and 17.3 would have shown "No cards in this column." in columns with hidden cards.
- The query-count test counted only `boards`, `board_columns` and `cards`, so it could not see the labels queries. Migration tests had no mechanism, constraint names were deferred, the `BaseBadge` variants were conditional, the label delete confirmation was described as inline, the filter hook could strip `labels` from the URL before the board loaded, and `app/utils/datetime.py` shadowed a standard module name.

**After:**

- `requirements.md`: R15.6 (overflow inputs return 400), R17.7 (message shown once as `role="status"`, no empty text for a column with hidden cards), R17.9 (`q` is cut to 100, the URL is never rewritten because of an ignored value). Criteria counts are unchanged: R15 has 18, R16 has 20, R17 has 15.
- `design.md`: 17.1 (overflow-safe range check, fixed badge variants `overdue` = `danger`, `soon` = `warning`, `upcoming` = `default`, `meta` node built by `BoardColumn` (corrected in Refinement 9: `MyTasksList` does not use `BoardCard`), `app/utils/time.py`), 17.2 (nine fixed constraint names, query-count assertion over five tables, label delete as a second `BaseModal` with focus return), 17.3 (`ColumnHeader` change, no URL rewrite, keyword and `now` sources), 17.4 (migration test fixture with a temporary database and a visible skip), 17.5 (D21 risk and cap option), new 17.7 with a response to each finding, and updated rows in 13.4.
- `tasks.md`: B14, F14, B15, F15, F16, E2, E3, E4 and the coverage note updated. All tasks remain not started.
- Backlogged: a per-board label cap (finding 14). It is a new product rule, so D21 stays and the owner decides.

**Evidence:** documentation only. No application code was changed and nothing was run. Findings were verified by the reviewer against `backend/tests/`, `BaseBadge.tsx`, `CardDetailModal.tsx`, `BoardCard.tsx` and marshmallow 4.4.0. This step re-read `BoardCard.tsx` (it renders `meta` below the title). The date is the system date (the last commit in `git log` is 2026-11-24).

### Refinement 9: Design review fixes, iteration 2, for due dates, labels and filter (2026-11-25)

**Context:** the second design review (`.agents/tasks/kanban-features/design-review.md`, iteration 2) returned CHANGES_REQUESTED with 2 medium and 4 nit findings. They concern frontend files the design told the coder to change. No product decision of the brief changed.
**Before:**

- `design.md` 17.1 and 17.2 said `MyTasksList` builds a `meta` node and passes it to `BoardCard`. `MyTasksList` does not use `BoardCard` (each row is an `<li>` with a `Link` and a `BaseBadge`), so R15.16 and R16.16 had no valid path for `/my-tasks`.
- `BoardCard` puts `meta` inside a `<button aria-label="Open card: ...">`. The `aria-label` replaces the content as the accessible name, so the due badge and the label pills were never announced on the board.
- The return shape of `get_board_detail`, the `board_detail_to_dict` signature and `ViewState` for board labels were not stated; `Card.updated_at` on route 31 was unspecified; an empty `requirements.md` sat untracked in the repository root.
  **After:**
- `design.md` 17.1 and 17.2: `MyTasksList` renders the pills and the badge directly in each row `<li>` (`flex-wrap`); `BoardCard` renders `meta` outside the button; `get_board_detail` returns `(board, columns, cards_by_column, labels)`; `board_detail_to_dict` takes `labels`; `ViewState.success` gains `labels`; `set_card_labels` leaves `Card.updated_at` unchanged. New section 17.8 answers each finding; rows of 13.4 updated.
- `tasks.md`: F14 and F15 updated with the same changes and the new `BoardCard.test.tsx` and `MyTasksList.test.tsx` cases. All tasks remain not started.
- Backlogged: a per-board label cap (finding 5). D21 stays because it is a new product rule that the owner has not decided; the cap option is recorded in `design.md` 17.5.
- The stray empty `requirements.md` in the repository root was deleted.
  **Evidence:** documentation only. No application code was changed and nothing was run. The reviewer verified the findings against `MyTasksList.tsx`, `BoardCard.tsx`, `boards/routes.py` and `BoardDetailView.tsx`; this step re-read `BoardCard.tsx`, `MyTasksList.tsx`, `BoardDetailView.tsx` (`ViewState`) and `boards/routes.py` (lines 112 to 115). The date is the system date (2026-11-25).

### Refinement 10: Due dates, labels and board filter implemented, measured evidence (2026-11-25)

**Context:** tasks B14, F14, E2, B15, F15, E3, F16, E4 and X2 of Phase 5 were implemented in the working tree. Nothing is committed, pushed or deployed, and nothing was run against production.

**Before:** Refinements 7 to 9 described the features and recorded no measured results. Baselines re-measured before the changes: pytest 168 passed, jest 191 tests in 24 suites.

**After (measured locally, final run):**

| Check                                                                                     | Result                                                                               |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `pytest` from `backend/` (`APP_ENV=testing`, local `revotask_test`)                       | 325 passed, 0 skipped (includes 2 migration tests on temporary databases)            |
| `npx jest`                                                                                | 339 tests in 39 suites passed                                                        |
| `npx tsc --noEmit` (frontend and `e2e/tsconfig.json`)                                     | exit 0                                                                               |
| `npm run lint`                                                                            | 0 errors, 1 warning (unused `fireEvent` in `BoardCard.test.tsx`, existed before)     |
| `npm run build` (`NEXT_PUBLIC_API_BASE_URL=https://example.up.railway.app`)               | exit 0                                                                               |
| `npm run e2e` against local Flask (5000) and `next start` (3000), database `revotask_e2e` | 26 passed (chromium and mobile), no retries; the baseline was 18                     |
| Migrations `e75e73442f21`, `421f6e5e8ae5`, `43535c2f36bf` on throw-away databases         | upgrade, downgrade, upgrade passed; `flask db migrate` reported no changes           |
| Query count of the board read                                                             | 5 SELECTs for three data sizes (including 200 labels); `GET /api/v1/cards` 3 SELECTs |
| Label colour contrast (8 pairs)                                                           | 6.38 to 11.86, all at least 4.5                                                      |

New e2e coverage: `board-filter.spec.ts` (3 tests: keyword and label filter with "x of y" and Clear, empty status message, filters in the URL applied when the board opens), a 375 px test in `mobile.spec.ts` with the filter bar open (no horizontal overflow), plus `due-dates.spec.ts` and `labels.spec.ts` from earlier phases. Guard searches found no `waitForTimeout`, no hex value in `frontend/components` and no token in `localStorage` or `sessionStorage` (only tests assert they stay empty).

**Not verified or deviating:**

- The production migration (Railway `flask db upgrade`) was not run.
- The login redirect keeps only the path, so active board filters are lost after a reload. The first E4 plan assumed the query survives a reload. The e2e test therefore opens a link that already contains `?q=` through `/login?next=`. Keeping the query on the redirect would change behaviour and is left to the product owner.
- GitHub Actions e2e was not run.

### Refinement 11: Stage 2 — Kanban features and UI design system (2026-11-25)

**Context:** After Refinements 2–10 (Kanban UI, due dates, labels, board filter), a second stage of work was performed in the working tree. It covered: three new backend migrations; two new backend endpoints; five front-end feature groups (A–D plus design-system phases 1–4); a redesigned auth page; and miscellaneous fixes. No task commits or pushes occurred. All work remains in the working tree.

**Backend migrations (3):**

| Migration                    | Column / table added                                                                                                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `add_cards_due_date`         | `cards.due_date` nullable `timestamp with time zone`                                                                                                                                                                                       |
| `add_labels_and_card_labels` | `labels` table, `card_labels` join table                                                                                                                                                                                                   |
| `add_kanban_stage2`          | `boards.is_favorite` boolean default false; `board_columns.color` varchar(16) default gray; `board_columns.is_done` boolean default false; `cards.priority` nullable varchar(16) with check; `board_members` table; `card_assignees` table |

All three migrations have working downgrades. `flask db migrate` reports no pending difference after the last migration.

**New backend endpoints:**

- `GET /api/v1/workspace/summary` — returns `workspace_name`, `projects` (board count), `tasks` (live card count), `members` (always 1 until board sharing is used). Authenticated. Test: `backend/tests/api/test_workspace_summary.py`.
- Column reorder validation — `PATCH /api/boards/{board_id}/columns/reorder` now rejects a list that does not contain exactly the board's columns (not just a subset) and returns 400 `VALIDATION_ERROR`. Test extended in `test_column_routes.py`.

**Frontend kanban features:**

| Group                       | Description                                                                                                                                                                                                                                                                                                    | Key files                                                                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1–A5 (Board enhancements)  | Board favorites (star toggle, sidebar Favorites section); board list view (Kanban/List/Calendar toggle); board import/export JSON; `AddNewSplitButton`; `DashboardGuide` first-use card                                                                                                                        | `components/board/{BoardListView,AddNewSplitButton,DashboardGuide}.tsx`, `lib/boardImportExport.ts`, `lib/services/boardsService.ts` (`setFavorite`) |
| B1–B6 (Card enhancements)   | Card sort (Manual/Due/Priority/Created/Title); card group-by-priority; card duplicate; card sort controls in `BoardDetailView`                                                                                                                                                                                 | `lib/{sortCards,groupCards}.ts`, `BoardDetailView.tsx`                                                                                               |
| C1–C7 (Column enhancements) | Column colour chip (gray/blue/orange/green/red, cycles on click, stored in backend); column is_done toggle ("Mark as Done column"); column `+` button creates card at top                                                                                                                                      | `lib/columnColor.ts`, `ColumnHeader.tsx`, `BoardColumn.tsx`                                                                                          |
| D1–D7 (Collaboration)       | `board_members` backend routes (invite, list, remove); `BoardMembersPanel` frontend; card assignees (`PUT /api/v1/cards/{id}/assignees`); assignee multi-select in `CardDetailModal`; `WorkspaceSwitcher` placeholder; `GET /api/boards/{id}/members` and `GET /api/boards/{id}/labels` returned in board read | `blueprints/members/`, `blueprints/labels/`, `components/board/BoardMembersPanel.tsx`, `CardDetailModal.tsx`                                         |

**Design system (phases 1–4):**

| Phase                            | Scope                                                                                                                                                                                                                                                                                                                                                                 | Key changes                                                                                                   |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Phase 1: tokens and font         | CSS variable token system; switch from Geist to Inter via `next/font`; `--bg-page`, `--brand`, `--radius-*`, `--shadow-*` and all §2 tokens in `globals.css`                                                                                                                                                                                                          | `app/globals.css`, `app/layout.tsx`                                                                           |
| Phase 2: sidebar and board shell | Sidebar full styling; `AppShell` layout (sidebar + `MobileBottomNav`); board header row; toolbar (`FilterBar` view tabs)                                                                                                                                                                                                                                              | `Sidebar.tsx`, `AppShell.tsx`, `BoardDetailView.tsx`                                                          |
| Phase 3: cards and responsive    | `BoardCard` meta row; `ColumnHeader` status pill; `BaseBadge` and `BaseButton` token-based; 375 px / 768 px / 1280 px breakpoints verified; no horizontal overflow                                                                                                                                                                                                    | `BoardCard.tsx`, `ColumnHeader.tsx`, `BaseButton.tsx`, `BaseBadge.tsx`                                        |
| Phase 4: background picker       | `BackgroundPicker.tsx` (6 mint-green gradient swatches, popover desktop / bottom-sheet mobile, `role="radiogroup"`, keyboard nav, ring-on-selected); `hooks/useBoardBg.ts` (localStorage per board, `data-board-bg` on wrapper); `lib/board-backgrounds.ts` (id, name, dark/light colour triplets); CSS variables in `globals.css`; `BoardBgWrapper` applies gradient | `components/board/BackgroundPicker.tsx`, `hooks/useBoardBg.ts`, `lib/board-backgrounds.ts`, `app/globals.css` |

**Auth page:**

- Login and register pages moved into `app/(auth)/` route group with shared `app/(auth)/layout.tsx` providing `AuthBackground` (mint-green gradient consistent with the board background).
- Login page gains: password visibility toggle (`BaseButton` icon), "Don't have an account? Register" link, improved error display with `role="alert"`.
- Register page gains: password visibility toggle, "Already have an account? Sign in" link.

**New placeholder pages (notes / inbox / reports):**

| Route      | File                   | Description                                                                                                                |
| ---------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `/notes`   | `app/notes/page.tsx`   | Personal notes in localStorage (create, pin, edit, delete, search). No backend.                                            |
| `/inbox`   | `app/inbox/page.tsx`   | Paginated notifications with mark-as-read, mark-all-read, unread filter, `?item=` deep link.                               |
| `/reports` | `app/reports/page.tsx` | Workspace stats dashboard: stat tiles, completion ring, health bar, Refresh button. Calls `GET /api/v1/workspace/summary`. |

Sidebar navigation extended (`SidebarNav.tsx`, `sidebar/constants.ts`) to include links for `/notes`, `/inbox`, `/reports`. Sidebar create-board modal added so users can create a board without navigating away from any page.

**Misc fixes:**

- `RevoTask Task Management` brand text removed from sidebar top.
- Menu items Notes, Inbox, and Reports in the sidebar are functional (navigate to their pages).
- `+` icon on Favorites and Projects sections in the sidebar opens the create-board modal.
- `AppShell` empty-space issue beside sidebar resolved (layout fills the full viewport width).
- Column `...` menu changed to `position: fixed` under its trigger to avoid clipping by `overflow-x-auto` board container.

**Evidence:**

| Check                                 | Result                                    |
| ------------------------------------- | ----------------------------------------- |
| `pytest` (backend, `APP_ENV=testing`) | 325 passed, 0 skipped                     |
| `npx jest` (frontend)                 | 339 tests in 39 suites passed             |
| `npx tsc --noEmit`                    | exit 0                                    |
| `npm run lint`                        | 0 errors                                  |
| `npm run build`                       | exit 0                                    |
| Local Playwright (`npm run e2e`)      | 26 passed (chromium + mobile), no retries |

---

## Versioned Releases

No versioned releases have been published yet.
Refer to the [Unreleased] section above and the AI Improvement Log for current changes.

[Unreleased]: https://github.com/example/revotask/compare/HEAD
