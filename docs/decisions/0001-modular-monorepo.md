# ADR 0001: Modular Monorepo

## Status
Accepted

## Decision
ClientSphere will use one repository containing the web application,
API, shared TypeScript package and Python intelligence service.

## Reasons
- Shared contracts reduce interface drift.
- One repository simplifies local development.
- Service boundaries remain explicit.
- CI can validate all components together.
- Independent deployment remains possible.

## Data Ownership
The Express API owns authoritative CRM data.
The Python service owns analytical computations and processing outputs,
not the authoritative CRM records.

## Consequences
Packages must maintain clear dependency boundaries.
Shared contracts must not contain database implementation details.
Cross-service communication must use explicit APIs or documented
data contracts.