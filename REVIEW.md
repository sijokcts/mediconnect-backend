# Patient Records Module — Code Review (`REVIEW.md`)

**Assessment:** MediConnect — AI Augmented Software Engineer (Intermediate, Healthcare)  
**Scope:** Initial AI-generated `src/patients/` module (Part 2 baseline prompt) vs. remediated production implementation  
**Reviewer:** SIJO JOSEPH K (Associate ID: 2329339)  

---

## Summary

The initial Patient Records module generated from the low-effort Copilot prompt lacked authentication, object-level authorization, DTO field whitelisting, clinic scoping, soft deletion, and PHI-safe audit logging. Shipping this code unchanged in a regulated healthcare platform would expose Protected Health Information (PHI) to unauthorized cross-patient and cross-clinic access, allow mass-assignment tampering, and destroy clinical audit trails via hard deletes.

---

## Findings Table

| # | Location (file + function) | Category | Severity | What's Wrong & Healthcare Impact | How I Detected It | Fix (Applied) |
|---|---|---|---|---|---|---|
| 1 | `src/middleware/auth.js` (absent in baseline) | Security — JWT | **Critical** | No JWT authentication middleware existed; without explicit algorithm pinning (`HS256`/`RS256`), tokens using `alg: none` or algorithm confusion could impersonate patients or clinicians and access PHI. | Manual security checklist + Copilot review prompt | **Applied:** Created `src/middleware/auth.js` pinning `algorithms: [configuredAlgorithm]` (`HS256`/`RS256` only) and rejecting `alg: none` with `401 INVALID_ALGORITHM`. |
| 2 | `src/middleware/auth.js` (absent in baseline) | Security — Token Claims | **High** | Token expiry and validity claims (`exp`, `iat`, `nbf`) were not validated. An expired or not-yet-valid token could grant unauthorized access to patient records. | Manual review against `.github/copilot-instructions.md` | **Applied:** Enforced numeric `exp`, `iat`, `nbf` checks in `authenticate`, returning `401 TOKEN_EXPIRED` or `401 INVALID_TOKEN`. |
| 3 | `src/patients/patient.service.js` (`create`, `update`) | Security — Mass Assignment | **Critical** | Direct request payload binding without a DTO whitelist allowed callers to supply privileged fields (`clinicId`, `ownerUserId`, `deactivated`, `deletedAt`), risking cross-clinic record tampering. | Copilot `#file` security review + manual DTO inspection | **Applied:** Added strict Zod schemas (`createPatientDtoSchema`, `updatePatientDtoSchema` in `patient.dto.js`); derived `clinicId` and `ownerUserId` exclusively from `actor` (JWT). |
| 4 | `src/patients/patient.service.js` (`getById`, `update`) | Authorisation — BOLA | **Critical** | Resource fetch and update looked up patients solely by `id` without verifying ownership or clinic role. Any authenticated user could read or modify another patient's PHI (Broken Object Level Authorisation). | Manual review (Copilot blind spot on business-level ownership) | **Applied:** Implemented `canAccessPatient(actor, patient)` and clinic-scoped repository lookups (`findByIdForClinic`); unauthorized calls return `403 FORBIDDEN_RESOURCE`. |
| 5 | `src/patients/patient.service.js` (`delete`) | Healthcare — Data Retention | **High** | Baseline delete permanently removed patient records from MongoDB (hard delete), violating healthcare data retention requirements and breaking historical appointment/audit references. | Manual HIPAA compliance review + Copilot `@workspace` review | **Applied:** Replaced with soft delete setting `deactivated: true` and `deletedAt: new Date()` via `PatientRepository`. |
| 6 | `src/patients/patient.service.js` (logging & errors) | Healthcare — PHI Exposure | **High** | Baseline logging risked emitting patient names, date of birth, email, or phone numbers into stdout/error logs, creating a HIPAA PHI leakage vector. | Manual review | **Applied:** Routed all access events through `writePatientAuditEvent` (`audit.logger.js`) using Pino structured logs with HMAC opaque references and zero PHI fields. |
| 7 | `src/patients/patient.service.js` (all methods) | Healthcare — Audit Trail | **High** | Read, create, update, and delete operations produced no clinical audit trail, making breach investigation and compliance reporting impossible. | Copilot `@workspace` architecture review | **Applied:** Added mandatory audit logging on every success, `not_found`, `denied`, and `error` path in `PatientService`. |
| 8 | `src/patients/patient.repository.js` (missing layer) | Architecture & Scoping | **High** | Baseline service imported database logic directly and ran unscoped queries without `clinicId` filtering, breaking `model -> repository -> service -> controller` separation and multi-clinic isolation. | Copilot `@workspace` review + manual inspection | **Applied:** Extracted `patient.repository.js` (only layer importing Mongoose), scoped queries by `clinicId`, and added compound indexes in `patient.model.js`. |
| 9 | `src/patients/patient.controller.js` / list endpoints | Performance — Pagination | **Medium** | No cursor-based pagination contract (`cursor`, `limit`, `nextCursor`, `hasMore`) was defined; naive list queries risk unbounded memory use and offset-skip degradation. | Manual review against performance rules | **Applied:** Added compound indexes on `patient.model.js` (`{ clinicId, deactivated, deletedAt, updatedAt }`) and enforced cursor-only pagination across list/analytics endpoints. |

---

## Security-Specific Review

### 1. JWT Algorithm Pinning
- **Finding:** Baseline code had no JWT verification; AI-generated JWT snippets frequently call `jwt.verify(token, secret)` without an explicit `algorithms` allowlist, leaving endpoints vulnerable to `alg: none` or RS256/HS256 key-confusion attacks.
- **Remediation:** `src/middleware/auth.js` restricts `SUPPORTED_ALGORITHMS` to `['HS256', 'RS256']`, explicitly rejects `alg: 'none'`, and passes `{ algorithms: [configuredAlgorithm] }` to `jwt.verify`. Verified in `tests/auth.middleware.test.js`.

### 2. Mass Assignment / DTO Whitelisting
- **Finding:** Even after initial remediation, the first generated create DTO accepted `clinicId` and `ownerUserId` from the request body.
- **Remediation:** `src/patients/patient.dto.js` whitelists only permitted patient fields (`name`, `dateOfBirth`, `email`, `phone`) with strict Zod schemas. `PatientService.create` derives `clinicId` and `ownerUserId` strictly from the verified JWT actor.

### 3. Token Expiry Validation (`exp`, `iat`, `nbf`)
- **Finding:** AI-generated middleware often relies on default verification without enforcing that `exp`, `iat`, and `nbf` are all present and valid numbers or returning machine-readable `401` codes.
- **Remediation:** `src/middleware/auth.js` explicitly validates `exp`, `iat`, and `nbf` numeric claims against current epoch time and returns `401 TOKEN_EXPIRED` or `401 INVALID_TOKEN`. *(Note: `iss` and `aud` validation is tracked as a pre-production enhancement in `TOOL_STRATEGY.md`.)*

### 4. Broken Object Level Authorisation (BOLA)
- **Finding:** `getById` and `update` initially trusted the route `:id` parameter without checking whether the caller owned the patient record or belonged to the same clinic.
- **Remediation:** `PatientRepository.findByIdForClinic` scopes lookups by `actor.clinicId`, and `PatientService.canAccessPatient` enforces patient self-access or authorised clinic-staff role before returning or mutating any record (`403 FORBIDDEN_RESOURCE`).

---

## Issues Copilot Introduced That Required Human Judgment

1. **Security — Caller-Controlled Ownership in Write DTOs (Mass Assignment / Trust Boundary):**  
   When generating the remediated Patient create DTO, Copilot included `clinicId` and `ownerUserId` as accepted input fields and only checked clinic equality downstream. An AI model optimizes for schema completeness rather than trust boundaries; it took human security judgment to recognize that ownership and tenant (`clinicId`) attributes must never be accepted from `req.body` and must instead be derived exclusively from the verified JWT context.

2. **Healthcare — Hard Delete & PHI Exposure in Logs:**  
   In the baseline generation, Copilot implemented standard CRUD deletion (`delete`) and generic logging/error handling. In a regulated healthcare environment, permanently deleting a patient record destroys legal medical audit trails and orphans clinical history, while logging raw patient objects leaks PHI (name, date of birth, contact details). Enforcing soft deletion (`deactivated`, `deletedAt`) and HMAC-opaque, PHI-free audit events required healthcare domain judgment beyond generic CRUD correctness.
