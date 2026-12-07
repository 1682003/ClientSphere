# ClientSphere API Documentation

## Base URL

Local development: `http://localhost:4201`

## Authentication

Protected endpoints require:

`Authorization: Bearer <JWT_TOKEN>`

Obtain a token through:

`POST /api/v1/auth/login`

Never commit real tokens or credentials.

## Main API modules

| Module | Base path |
|---|---|
| Authentication | `/api/v1/auth` |
| Organization | `/api/v1/organization` |
| Dashboard | `/api/v1/dashboard` |
| Leads | `/api/v1/leads` |
| Contacts | `/api/v1/contacts` |
| Companies | `/api/v1/companies` |
| Sales | `/api/v1` |
| Activities | `/api/v1/activities` |
| Workflows | `/api/v1/workflows` |

## Health checks

- `GET /health`
- `GET /health/ready`

## Workflow execution

Workflow execution is asynchronous.

1. Create a workflow.
2. Enable the workflow.
3. Execute it using `POST /api/v1/workflows/{id}/execute`.
4. Check execution history using `GET /api/v1/workflows/{id}/executions`.
5. The BullMQ worker processes queued actions.

## Error handling

Errors use structured JSON responses containing an error code and message.

Common HTTP statuses:

- 400: Invalid request
- 401: Authentication required
- 403: Insufficient permissions
- 404: Resource not found
- 409: Resource conflict
- 500: Internal server error
- 503: Dependency unavailable

## Multi-tenancy and security

- Protected API operations require authentication.
- CRM records are organization-scoped.
- Role-based permissions control sensitive operations.
- Do not expose JWT secrets, database credentials or Redis credentials.

## OpenAPI

See `docs/api/openapi.yaml`.

Note: The OpenAPI specification documents the principal API routes. It is not yet a complete generated contract for every request and response schema.
