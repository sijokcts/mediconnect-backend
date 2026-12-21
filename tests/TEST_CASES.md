# MediConnect — Unit & Integration Test Case Documentation

**Associate ID:** 2329339 · **Name:** SIJO JOSEPH K  
**Test Runner:** Jest (`node --experimental-vm-modules node_modules/jest/bin/jest.js`) + Supertest  
**Execution Command:** `npm test -- --runInBand`  
**Verified Run Result (2026-12-21):** **6 test suites passed (6/6), 32 tests passed (32/32)**

---

## Summary by Test Suite

| Suite | File | Tests | Status | Focus |
|---|---|---:|---|---|
| 1 | `tests/missedAppointmentRecovery.test.js` | 9 | PASS | End-to-end missed appointment detection, 7-day recovery, chronic care-gap, BOLA 403, admin 403 |
| 2 | `tests/appointment.routes.test.js` | 6 | PASS | Express routes, async scan job acceptance, BOLA 403 mapping, cursor analytics, role checks |
| 3 | `tests/noShowDetection.service.test.js` | 3 | PASS | No-show batch detection, care-gap threshold (>2), admin role enforcement |
| 4 | `tests/recoveryTracking.service.test.js` | 4 | PASS | Rebook linking, service-layer BOLA, attended completion, 7-day expiration |
| 5 | `tests/patient.service.test.js` | 6 | PASS | Patient BOLA, soft delete, clinician update, self-access, JWT-derived clinic/owner |
| 6 | `tests/auth.middleware.test.js` | 4 | PASS | JWT verification, `exp` validation, `alg: none` rejection, unexpected algorithm rejection |
| **Total** | **6 suites** | **32** | **PASS** | |

---

## Detailed Test Cases

### 1. `tests/missedAppointmentRecovery.test.js` (`describe('Missed appointment recovery')`)

| # | Test Name | Coverage / Requirement | Status |
|---|---|---|---|
| 1 | `marks a scheduled appointment as no-show after scheduledEnd` | Core no-show detection after appointment end time passes | PASS |
| 2 | `repository query limits detection to scheduled appointments already past scheduledEnd` | Index-backed query filter verification | PASS |
| 3 | `a cancelled appointment within its cancellation window is excluded by the conditional write` | Valid cancellation edge case — never flagged as no-show | PASS |
| 4 | `uses the rolling 90-day interval and alerts only above two no-shows` | Chronic no-show threshold (>2 in 90 days) | PASS |
| 5 | `marks recovery attended when the rebooked visit is attended within seven days` | Successful 7-day recovery workflow | PASS |
| 6 | `expires pending recovery after seven days without a rebook` | Recovery expiration after 7-day window lapses | PASS |
| 7 | `emits a care-gap alert for a patient with more than two recent no-shows` | Care-gap escalation to care coordinator | PASS |
| 8 | `patient A cannot GET recovery for patient B appointment` | **BOLA:** cross-patient `GET /appointments/:id/recovery` returns `403` | PASS |
| 9 | `patient-role JWT cannot start an admin no-show scan` | **Admin-only:** non-admin `POST /scan/no-shows` returns `403` with machine-readable code | PASS |

### 2. `tests/appointment.routes.test.js` (`describe('appointment routes')`)

| # | Test Name | Coverage / Requirement | Status |
|---|---|---|---|
| 10 | `returns machine-readable 403 for non-admin scan requests` | Admin route authorization + machine-readable error code | PASS |
| 11 | `accepts admin scans asynchronously with a job ID` | Admin `POST /scan/no-shows` accepted response contract | PASS |
| 12 | `returns recovery details through the BOLA-aware service` | Authorised `GET /appointments/:id/recovery` happy path | PASS |
| 13 | `maps recovery BOLA denial to machine-readable 403` | BOLA error-to-HTTP `403` response mapping | PASS |
| 14 | `returns the cursor analytics response shape and rejects page pagination` | Cursor pagination (`nextCursor`, `hasMore`) and rejection of `page`/`skip` | PASS |
| 15 | `rejects scheduler access to admin-only analytics` | Role-based access control on `GET /analytics/no-shows` | PASS |

### 3. `tests/noShowDetection.service.test.js` (`describe('NoShowDetectionService')`)

| # | Test Name | Coverage / Requirement | Status |
|---|---|---|---|
| 16 | `marks no-shows, sends recovery outreach, and emits chronic no-show care-gap alert` | Full detection + notification + care-gap orchestration | PASS |
| 17 | `does not emit care-gap alert for two or fewer no-shows` | Non-chronic boundary condition (≤2 no-shows) | PASS |
| 18 | `rejects non-admin scan requests` | Service-level admin role guard | PASS |

### 4. `tests/recoveryTracking.service.test.js` (`describe('RecoveryTrackingService')`)

| # | Test Name | Coverage / Requirement | Status |
|---|---|---|---|
| 19 | `links a same-patient rebooked appointment and audits the transition` | Rebooking link + clinical audit logging | PASS |
| 20 | `rejects rebooking for a different patient before updating` | Service-layer BOLA check on rebook matching | PASS |
| 21 | `completes recovery only after the linked appointment is attended` | State transition integrity (`rebooked` -> `attended`) | PASS |
| 22 | `expires pending recovery after the seven-day window` | 7-day expiration transition | PASS |

### 5. `tests/patient.service.test.js` (`describe('PatientService')`)

| # | Test Name | Coverage / Requirement | Status |
|---|---|---|---|
| 23 | `getById returns 403 BOLA_FORBIDDEN for a patient owned by another user` | Patient read BOLA protection | PASS |
| 24 | `authorised clinician can update a patient` | Clinic-scoped clinician update + audit | PASS |
| 25 | `delete performs a soft delete rather than removing the patient` | Soft delete (`deactivated`, `deletedAt`) — no hard delete | PASS |
| 26 | `update returns FORBIDDEN_RESOURCE for a cross-patient access attempt` | Patient update BOLA protection | PASS |
| 27 | `patient can access an own record through the userId link` | Patient self-access happy path | PASS |
| 28 | `create derives clinic and owner from the authenticated actor` | Mass-assignment / ownership trust-boundary regression test | PASS |

### 6. `tests/auth.middleware.test.js` (`describe('authenticate middleware')`)

| # | Test Name | Coverage / Requirement | Status |
|---|---|---|---|
| 29 | `sets req.user from verified claims` | Valid JWT sets `req.user` (`sub`, `clinicId`, `role`) | PASS |
| 30 | `rejects an expired token` | `exp` validation returns `401 TOKEN_EXPIRED` | PASS |
| 31 | `rejects alg none` | Rejects unsigned `alg: none` tokens | PASS |
| 32 | `rejects an unexpected configured algorithm` | Algorithm pinning (`HS256`/`RS256` allowlist enforcement) | PASS |

---

## How to Run Locally

```bash
npm install
npm test -- --runInBand
```
