# ClientSphere

Enterprise CRM, sales pipeline and workflow automation platform.

## Architecture

- Frontend: Next.js, React and TypeScript
- Backend: Express and TypeScript
- Database: PostgreSQL with Prisma (planned)
- Cache and jobs: Redis with BullMQ (planned)
- Intelligence: Python, FastAPI and Pydantic
- Infrastructure: Docker Compose

## Development ports

- Web: 3201
- API: 4201
- PostgreSQL: 25432
- Redis: 26379
- Intelligence: 28000

Use synthetic data and sandbox integrations during development.

## Communications Sandbox

ClientSphere includes sandbox communication records for email, calendar events, and calls.
These records are stored in the CRM. No real emails, calls, or external calendar synchronization
are performed.

API documentation: `docs/api/communications.md`
Postman collection: `docs/postman/ClientSphere.postman_collection.json`
