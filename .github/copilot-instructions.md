# MediConnect Copilot Instructions

Follow these instructions for every change in this repository. MediConnect is a
regulated healthcare backend; prefer secure, auditable, and testable behavior
over shortcuts.

## 1) Technology stack declaration

- **Runtime and framework:** Node.js and Express.
- **Database and ORM:** MongoDB and Mongoose.
- **Validation:** Zod for request, response, configuration, and DTO boundaries.
- **Authentication:** JWT with signed, verified bearer tokens.
- **Logging:** Pino for structured application and audit logs.
- **Testing:** Jest and Supertest.
- Use ES modules and existing CommonJS/ESM conventions consistently within a module.

## 2) Architecture: model -> repository -> service -> controller

- Organize code in this order: Mongoose **model** -> repository -> service ->
  controller.
- **Controllers** must handle HTTP concerns only: authentication context,
  Zod validation, calling a service, and translating typed service errors to
  HTTP responses.
- **Services** implement business logic and authorization decisions. Services
  must not import Mongoose and must not directly use Mongoose models or database
  APIs.
- **Repositories** are the only database-access layer. Repositories may touch
  MongoDB/Mongoose and must contain database queries, writes, transactions,
  projections, and cursor logic.
- Repositories must not implement HTTP responses, JWT parsing, or business
  policy. Models must contain schema, validation, and index declarations;
  repositories own data access operations.
- Keep route registration thin and pass validated DTOs into controllers/services.

## 3) Coding standards

- Use concise, descriptive lowerCamelCase for variables and functions,
  UpperCamelCase for classes and Mongoose model names, and UPPER_SNAKE_CASE for
  constants.
- Use clear kebab-case or lowerCamelCase file names consistently with the
  surrounding module.
- Use JSDoc comments on every public service method, including purpose,
  parameters, return value, thrown errors, and side effects where relevant.
- Use Pino structured logging with stable field names and `err` for errors.
  Do not use `console.log`, `console.info`, `console.warn`, or `console.error`.
- Log only operational context and identifiers that are explicitly permitted.
- Use typed or named application errors with specific machine-readable error
  codes. Translate known errors in one central HTTP error handler.
- Do not use catch-all success/error fallbacks or swallow errors. Do not catch
  `Error` and return a generic success response. Log and rethrow or return a
  specific error with context.
- Never expose stack traces or internal database errors to API clients.

## 4) Healthcare, PHI, HIPAA-aligned handling, and audit

- Treat names, dates of birth, addresses, phone numbers, email addresses,
  medical record numbers, appointment details, diagnoses, and any data that
  could identify or expose a patient as PHI.
- **PHI must never appear in Pino logs, HTTP error bodies, metrics, tracing
  attributes, or audit payloads.**
- Patient identifiers are sensitive: do not log raw patient or medical record
  IDs. Where identification is needed for debugging or audit, use opaque,
  access-controlled references or non-reversible audit identifiers.
- Apply HIPAA-aligned least privilege, integrity, confidentiality,
  minimum-necessary access, retention, secure configuration, and accountable
  audit practices.
- Every data access event must produce exactly one audit log entry, including
  reads, searches, creates, updates, soft deletes, exports, and denied or failed
  access attempts.
- Audit entries must include actor identity, actor role, clinic context,
  action, resource type, opaque resource reference, timestamp, outcome, and
  request/correlation ID. Never include PHI or raw patient identifiers in the
  audit payload or audit log message.
- Encrypt PHI in transit and at rest, use approved secret/configuration storage,
  and avoid logging, caching, or returning data beyond minimum necessary scope.

## 5) Soft deletion: patients

- Patients must use soft deletion only. Patient records must contain
  `deactivated` and `deletedAt` fields and must never be physically removed.
- Implement patient deactivation and deletion semantics with `deactivated:
  true` and a defined `deletedAt` timestamp; active reads must filter
  `deactivated: false` and `deletedAt: null`.
- Do not use `findOneAndDelete`, `deleteOne`, `deleteMany`, `remove`, or
  equivalent hard-delete operations for patient records.
- Preserve audit history and add restoration/deactivation behavior where
  required rather than purging records.

## 6) JWT security

- JWT verification is mandatory for protected routes.
- Pin accepted algorithms explicitly: accept only `HS256` or `RS256`. Configure
  and verify the matching key type and never auto-load a key from untrusted
  input.
- Reject `alg: "none"` and any algorithm not explicitly listed as allowed.
- Validate the JWT `exp`, `iat`, and `nbf` claims in addition to the signature.
  Reject expired, future-issued, or not-yet-valid tokens.
- Validate issuer and audience claims against configuration, and enforce required
  roles and `clinic_id`.
- JWT verification failures and missing/invalid credentials must return HTTP
  `401` with a stable machine-readable code, for example
  `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `TOKEN_INVALID_SIGNATURE`,
  `TOKEN_ALGORITHM_NOT_ALLOWED`, or `TOKEN_CLAIM_INVALID`.
- Do not leak token contents or verification internals in responses or logs.

## 7) Secure writes and Zod DTO whitelisting

- Every POST, PUT, PATCH, and other write endpoint must validate the complete
  request body and relevant route parameters with Zod before service or
  repository calls.
- Use Zod DTO schemas that whitelist allowed fields and strip or reject unknown
  fields (`.strict()` or an equivalent allowlist). Never forward raw
  `req.body` into a service or repository.
- Never use `Model.create(req.body)` or pass `req.body` directly to
  `findByIdAndUpdate`, `findOneAndUpdate`, `updateOne`, or bulk update APIs.
- Construct explicit update documents from parsed and authorized DTO fields only.
  Reject forbidden fields, mass assignment, role changes, ownership changes,
  and clinic changes unless an explicit privileged operation authorizes them.
- Validate and sanitize values as defined by the schema and retain a typed,
  allowlisted representation throughout the write path.

## 8) BOLA: object-level authorization

- Every fetch-by-ID or other direct resource access must verify that the
  authenticated principal owns the resource or is an authorized clinician
  authorized for that patient/resource.
- Enforce BOLA in the service layer before repositories return restricted
  resource data. Do not rely only on route middleware or client-side checks.
- A repository query that can access a patient or appointment must be scoped
  by `clinic_id` from the verified JWT. Missing or mismatched `clinic_id` is
  forbidden.
- Cross-tenant or unauthorized object access must return HTTP `403` with a
  machine-readable code such as `BOLA_FORBIDDEN`.
- Return no existence-confirming details in forbidden responses; avoid leaking
  whether an object exists.

## 9) Performance: cursor pagination

- List endpoints must use cursor-based pagination with a bounded `limit`.
- Responses must include `nextCursor` and `hasMore` fields.
- A cursor must be opaque and encoded from the stable sort key(s), not an
  exposed database secret or PHI.
- Stable ordering and indexed cursor fields are required for list queries.
- **Do not use page, skip, or offset parameters or database skip/offset
  operations.** No `page`, `offset`, `.skip()`, or `$skip` pagination.
- Apply clinic, authorization, and deactivation filters before cursor filtering.

## 10) No-show scan

- The missed-appointment/no-show scan must expose a configurable `batchSize`.
- Process batches and commit database state independently: a failure in one
  batch must not roll back or depend on unrelated completed batches.
- Persist the last successfully processed cursor after each independent batch
  commit.
- On restart, resume from the persisted last cursor rather than restarting at
  the beginning. Provide an idempotent retry/recovery path and bounded retries.
- Ensure notification side effects are at-most-once or explicitly idempotent,
  and never allow cursor progress to outrun a completed batch commit.

## 11) Database indexes

- Every Mongoose model used for application queries must declare **at least two
  database index declarations** using `schema.index(...)` or equivalent model
  index configuration.
- Document or name each index's columns, index type (for example compound,
  unique, or TTL), and the exact query pattern it supports. Add comments only
  when the query rationale is not apparent.
- Cursor, clinic-scoping, soft-delete, and authorization fields must be indexed
  when used in normal list or lookup predicates.
- Add indexes only for measured or clear query requirements; do not use
  unbounded arrays or indexes that expose no supported query pattern.

## 12) Testing: Jest, Supertest, notifications, and authorization

- Test with Jest and Supertest for HTTP behavior, Zod validation, service logic,
  repositories, audit events, and database integration where available.
- Mock notifications and external systems in unit and integration tests. Verify
  notification calls rather than delivering real messages.
- Every protected resource test suite must include an unauthorized cross-patient
  or cross-clinic BOLA test that expects HTTP `403` with
  `BOLA_FORBIDDEN`.
- Include admin-only endpoint tests that verify non-admin callers receive HTTP
  `403` and correct machine-readable authorization codes.
- Add tests for JWT `alg: "none"`, disallowed algorithms, expired/future/not-yet-
  valid tokens, write-field allowlisting, soft deletion, cursor pagination,
  audit log redaction, and PHI absence in logs and audit payloads.
- Tests must not use real PHI, patient secrets, notification providers, or
  production database credentials.