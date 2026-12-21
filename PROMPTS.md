# MediConnect SBA — Prompt log
Associate ID: 2329339
Name: SIJO JOSEPH K

## Pre-Section 1 — Licence
- Mode: Ask
- Prompt: What is the email address for the user logged into my current GitHub Copilot session in VS Code?

## SECTION 1 — copilot-instructions.md
- Mode: [Ask / Agent]
- Feature: @workspace
- Prompt: @workspace Create .github/copilot-instructions.md for MediConnect, a regulated healthcare backend.

Stack: Node.js, Express, Mongoose, MongoDB, Zod, Pino, JWT, Jest, Supertest.

The file MUST explicitly include these sections and rules (evaluators will screenshot the full file):

1) Technology stack declaration
2) Architecture: model → repository → service → controller (services must not import Mongoose; repositories only touch the database)
3) Coding standards: naming, JSDoc on public service methods, structured logging, no console.log, specific errors not catch-all
4) Healthcare: PHI never in logs; patient identifiers sensitive; HIPAA-aligned handling; every data access event produces an audit log entry (no PHI in audit payload)
5) Soft delete: patients use deactivated + deletedAt only; no hard deletes
6) Security JWT: algorithms pinned to HS256 or RS256 only; reject alg "none"; validate exp, iat, nbf; 401 with machine-readable codes
7) Security writes: DTO whitelisting with Zod on all write endpoints; forbid Model.create(req.body) or passing req.body to findByIdAndUpdate
8) BOLA: every fetch-by-ID verifies owner or authorised clinician; queries scoped by clinic_id from JWT
9) Performance: list endpoints use cursor + limit, response nextCursor + hasMore; forbid page/skip/offset
10) No-show scan: configurable batchSize, independent batch commits, restart from last cursor
11) Minimum 2 database index declarations required in ORM models (columns, index type, query supported)
12) Testing: Jest; mock notifications; require BOLA 403 and admin-only 403 tests

Use clear markdown headings. Write for GitHub Copilot to follow in this repository.
- Word: Screenshot 1.2 (+ 1A written)
## SECTION 2 — Patient generation (unmodified)
- Mode: [Ask / Edit / Agent]
- Prompt (exact): Generate a Patient model and a Patient service with create, update, get-by-id, and delete functions. Use a database.
- Files saved: src/patients/[model], src/patients/[service]
