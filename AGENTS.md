# OAU Connect backend

This Express and TypeScript API serves the OAU Connect PWA. Prisma manages PostgreSQL access. The frontend lives in the sibling `project-frontend` repository.

## Engineering principles

- **UWC — Understandable and Well-explained Code.** Explain important decisions, especially payment and attendance rules, in language suitable for a developer learning JavaScript.
- **RC — Readable Code.** Use clear names and follow existing route, validation and service patterns.
- **FTFD — Follow The Figma Design.** Before UI changes, inspect the relevant frontend exports in `design-reference/mobile` and `design-reference/desktop` and use existing `public/brand` assets.
- **SSOT — Single Source of Truth.** The backend determines authentication, roles, payments, enrolments and attendance. Use its persisted records and verified provider results.
- **TBD — Test Before Delivery.** Check the changed behavior, including denied access, retries and failure paths. Report actual results.
- **ST — Systems Thinking.** Trace how a write affects other features. For example, check how payment confirmation affects capacity and pass eligibility, and how attendance dates affect roster counts.
- **NHD — No Hardcoded Data.** Never fabricate successful transactions, attendance or statistics. Keep fixtures and provider mocks confined to their intended environments.
- **DSH — Dynamic State Handling.** Return distinct pending, successful, empty, unavailable and failed outcomes where applicable so clients can show the correct state.
- **MUI — Motion User Interface.** When working across repositories, preserve skeleton loading, smooth transitions, accessible feedback and reduced-motion support.
- **PUI — Preserve User Interface.** Preserve approved responsive layouts and functionality. Avoid unnecessary redesigns. Return safe errors that clients can translate into user-facing messages. Never display developer-facing messages to users.

## Contracts and security

- Before implementation, inspect the relevant registered routes, authorization, validators, service logic, serializers and frontend callers. Verify request and response shapes against the working tree.
- Enforce role and ownership checks on the server. Never grant paid access based on a browser redirect or treat HTTP success alone as accepted attendance.
- Never expose credentials, tokens or sensitive personal information in logs, reports, fixtures or to unauthorized clients. Return only fields needed for the authorized operation.
- Use mocks or an isolated test database. Never run destructive database tests against Supabase development or production data. Check the effective database target before database-backed Jest runs. `tests/setup.ts` retains an existing `DATABASE_URL`, and suites such as `tests/auth.test.ts` delete rows.
- Obtain explicit approval before applying migrations, resetting databases, changing payment credentials or deploying.

## Workflow and verification

- Check the branch and working tree first. Preserve all uncommitted work, including untracked files. Never switch branches, commit, push or terminate running servers without explicit approval.
- Inspect relevant files before editing. Keep changes focused and avoid unrelated refactoring, investigations, repeated reads or unnecessary searches. Keep progress updates concise.
- Prefer focused tests during development. Before delivery, run comprehensive relevant tests, lint, typechecks and builds where configured. Backend scripts include `npm test`, `npm run typecheck` and `npm run build`. Apply the test database safeguards above.
- Report checks actually run, failures, skipped checks and unresolved limitations. After implementation batches, update the shared `../project-frontend/IMPLEMENTATION_ROADMAP.md` with verified contracts, outcomes and remaining work.
