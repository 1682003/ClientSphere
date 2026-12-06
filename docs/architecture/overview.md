# ClientSphere Architecture

## 1. Architecture Style

ClientSphere uses a modular monorepo with clearly separated application
and service boundaries.

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript, Tailwind CSS |
| API | Node.js, Express, TypeScript |
| Database | PostgreSQL |
| ORM | Prisma |
| Cache | Redis |
| Background Jobs | BullMQ |
| Intelligence | Python, FastAPI, Pydantic |
| Shared Contracts | TypeScript |
| Containers | Docker |
| CI/CD | GitHub Actions |
| Testing | Vitest, Supertest, Pytest, Playwright |

## 3. Repository Structure

- apps/web: CRM user interface.
- apps/api: Authoritative CRM backend and business logic.
- packages/shared: Shared TypeScript contracts and types.
- services/intelligence: Data processing, lead scoring and sales analytics.
- infra/docker: Container infrastructure.
- docs: Architecture, operational and submission documentation.
- scripts: Development and operational scripts.

## 4. Service Ownership

The Express API owns authoritative CRM data and business transactions.

PostgreSQL is the persistent source of truth.

The Python intelligence service handles analytics, lead processing,
scoring and forecasting. It must not independently modify authoritative
CRM records.

Redis supports caching and background job coordination.

The frontend accesses CRM data through documented backend APIs.

## 5. Multi-Tenancy

Every organization-owned record must have an organization boundary.

Queries must enforce organization isolation on the server.

Client-provided organization IDs must never be trusted as authorization.

## 6. Relationship Requirements

- A contact can belong to multiple companies.
- A company can have multiple contacts.
- An opportunity can have multiple assigned sales representatives.
- Activities must preserve ownership and relationship information.
- Historical changes must be auditable.

These relationships must be implemented with relational tables,
foreign keys and appropriate indexes.

## 7. Background Processing

Long-running imports, scoring and automation tasks must execute through
background workers.

Jobs should be retry-safe and idempotent.

Failed jobs must retain execution history.

## 8. Security

- Authentication is enforced by the backend.
- Authorization is enforced for every protected operation.
- Sensitive configuration is stored in environment variables.
- Passwords must be hashed.
- Organization isolation must not depend on frontend filtering.
- Sensitive record access and modifications must be auditable.

## 9. API Conventions

- Versioned API routes.
- Consistent JSON responses.
- Pagination for collection endpoints.
- Validation at API boundaries.
- Request IDs for traceability.
- Standardized error codes.
- Explicit transaction boundaries.

## 10. Integration Boundaries

Email, calendar and telephony integrations begin in sandbox/mock mode.
External integrations must expose their connection status and retain
appropriate execution logs.