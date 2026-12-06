# Data Integrity Rules

## Organization Isolation
Every organization-owned entity must be scoped to its organization.
Cross-organization relationships are prohibited unless explicitly
supported by a future, documented requirement.

## Contacts and Companies
Contacts and companies use a many-to-many relationship.
A contact must not be restricted to one company.

## Opportunities and Sales Teams
An opportunity can have multiple sales representatives.
The assignment relationship must be stored explicitly.

## Transactions
Multi-record business operations must use database transactions.

## Duplicate Prevention
Import processing must normalize identifying values and detect
duplicate candidates before creating records.

## Concurrent Updates
Updates must detect conflicting edits where appropriate.
Critical transitions must be validated on the server.

## Audit History
Sensitive changes must record the actor, organization, entity,
operation and relevant change metadata.

## Deletion
Use explicit deletion policies. Preserve historical references where
business and audit requirements demand them.