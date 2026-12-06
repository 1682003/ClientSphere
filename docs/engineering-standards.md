# Engineering Standards

## TypeScript
- Enable strict TypeScript checks.
- Avoid any unless there is a documented reason.
- Validate untrusted input at API boundaries.
- Keep business logic outside route handlers.
- Use shared contracts for cross-package interfaces.

## Python
- Use type hints.
- Validate request and response data with Pydantic.
- Keep analytics calculations deterministic and testable.
- Document assumptions behind forecasts and scoring.

## API
- Validate parameters, query strings and request bodies.
- Apply organization and record-level authorization.
- Use consistent response and error formats.
- Implement pagination and filtering for collection endpoints.
- Use transactions for related database changes.

## Database
- Use reviewed Prisma migrations.
- Add indexes for frequently queried fields.
- Enforce foreign keys and uniqueness constraints.
- Avoid destructive production migrations.
- Never use database resets as a routine development fix.

## Security
- Never commit real secrets.
- Never log passwords, tokens or sensitive credentials.
- Apply least-privilege access.
- Verify authorization on the server.

## Testing
- Test successful and failing paths.
- Test organization isolation.
- Test relationship integrity.
- Test duplicate imports and retry behavior.
- Add regression tests for every fixed defect.

## Git
- Use meaningful commit messages.
- Review staged files before committing.
- Keep generated dependencies and build output out of Git.
- Never commit real environment files.