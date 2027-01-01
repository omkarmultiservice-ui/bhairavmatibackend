# BhairavMati Analytics — Next.js API backend

Next.js 15 App Router, TypeScript, MySQL/TiDB driver and Vercel Node.js runtime.

## Route catalogue

| Operation | Method and route |
|---|---|
| addProperty / getProperty | POST, GET /api/v1/properties (GET supports ?id=) |\n| approveProperty / rejectProperty | POST /api/v1/properties/:id/approval |
| addAgent | POST /api/v1/agents |
| addEmployee | POST /api/v1/employees |
| addSiteArea | POST /api/v1/site-areas |
| allocateAgent | POST /api/v1/allocate-agent |
| allocateEmployee | POST /api/v1/allocate-employee |
| createNewDeal | POST /api/v1/deals |
| getDealStage | GET /api/v1/deals/:id/stage |
| addAgreementsToDeal | POST /api/v1/deals/:id/agreements |
| addDocumentsToDeal | POST /api/v1/deals/:id/documents |
| addNewPurchaseOrder | POST /api/v1/purchase-orders |
| uploadVendorInvoice | POST /api/v1/vendor-invoices |
| addToGeneralLedger | POST /api/v1/general-ledger |
| getTotalCostFordeal | GET /api/v1/deals/:id/total-cost |

GET list endpoints are also available for agents, employees, site areas and deals. Health check: GET /api/v1/health.

## Authentication and organisation scope

Except health, handlers require `Authorization: Bearer <BACKEND_API_TOKEN>` and `x-organization-id: <numeric id>`. Never put BACKEND_API_TOKEN in frontend JavaScript or a NEXT_PUBLIC variable. A trusted frontend server route should validate the end-user session and forward an organisation ID authorised for that user. The shared token is a service credential, not a replacement for end-user RBAC.

## Environment

Set these in Vercel Project Settings → Environment Variables:

- DATABASE_HOST
- DATABASE_PORT (TiDB Cloud commonly uses 4000)
- DATABASE_NAME
- DATABASE_USER
- DATABASE_PASSWORD
- DATABASE_SSL=true
- DATABASE_POOL_MAX=5
- BACKEND_API_TOKEN\n- PROPERTY_APPROVER_AGENT_ID=1 (Ravi's configured agent record)\n- PROPERTY_APPROVER_AGENT_TOKEN (a separate long random secret, known only to Ravi and the trusted server-side caller)

The database user should have only the required permissions. Do not commit secrets.

## Property approval enforcement\n\n`POST /api/v1/properties/:id/approval` accepts `{ "decision": "APPROVED" | "REJECTED", "remarks": "optional" }` and requires `x-property-approver-token` matching `PROPERTY_APPROVER_AGENT_TOKEN`. The backend does not accept an agent ID or organisation ID from the request as proof of identity. It loads the configured agent ID from the server environment, verifies that agent is ACTIVE and is the active approver in `re_property_approval_config`, derives the organisation from that agent's database row, locks the property row, and permits decisions only while `approval_status` is `PENDING`. Each decision is recorded in `re_property_approval_history`. Run `database/migrations/20270101_property_approval_history.sql` in TiDB before using the endpoint.\n\nThe separate approver token must be set in the backend Vercel project and must not be exposed in browser code. The current frontend's temporary Admin access-code session is not Ravi-specific authentication; do not proxy this endpoint from the browser until a trusted server-side Ravi session has been implemented.\n\n## Important integration limitations

These handlers are initial API integrations and require the corresponding `re_` schema tables and columns to exist. No SQL migration was run against your live TiDB database as part of this commit.

- The allocation handlers check existing active locks, but the SELECT-then-INSERT pattern is not fully race-proof without a database-enforced uniqueness strategy and retry handling. Add that before concurrent production allocation.
- Deal creation writes a stage history entry but does not yet provide a controlled stage-transition POST handler. Lock creation/release on NEGOTIATION, ON_HOLD and terminal stages still needs to be implemented as a single audited transactional workflow.
- Agreement creation stores agreement metadata. Document linking attaches an existing DMS record; it does not upload binary files.
- Vendor invoice endpoint records invoice metadata; it does not upload invoice files or store them in private object storage.
- General ledger checks debit/credit balance and writes a posted journal, but idempotency-key uniqueness, posting approval, reversal-only corrections and immutable posted entries must be enforced before production.
- Total-cost endpoint reports operational cost components separately. Do not double count purchase items and their vendor invoices.
- The routes currently use a service bearer token and organisation header; production requires end-user authentication, RBAC and record-level permission checks at the trusted frontend/backend boundary.

Run `npm install`, then `npm run typecheck` and `npm run build` in CI/Vercel. Do not connect the public frontend until schema compatibility and security checks pass.


## Sale and Rental deal workflow

Run `database/migrations/20270101_sale_rental_deal_workflow.sql` in TiDB before enabling the Deal pages. It creates the customer and employee tables (if absent), separate SALE/RENTAL stage catalogues, deal records, stage history, activities, resource locks and lock history, plus agent-to-site-area eligibility mapping. It seeds the initial stage sequences idempotently.

- `GET/POST /api/v1/customers`: list and create customers.
- `GET /api/v1/deal-stages?deal_type=SALE|RENTAL`: active stage catalogue.
- `GET/POST /api/v1/deals`: list and create tenant-scoped deals.
- `GET/POST /api/v1/deals/:id/stage`: read workflow history or perform a reason-required stage transition.
- New deals must start at the first active stage and require an approved property of matching listing type, active employee, and active verified agent.
- Stage progression is sequential. Entering NEGOTIATION acquires employee and agent locks in a transaction after checking active status and agent site-area eligibility. COMPLETED, LOST and CANCELLED release those locks. ON_HOLD is not a terminal outcome and must not release locks.
- The active-lock table has one row per organisation/resource; lock history records allocations and releases.

The migration must be executed and the live schema diagnostic checked before end-to-end tests. The existing temporary Admin session and service-token proxy are not a substitute for production-grade per-user RBAC and actor attribution. Do not treat the current workflow as production-secure until those controls are implemented and tested.


## Centralised Lead Intake Engine

Run `database/migrations/20270101_central_lead_intake.sql` in the target TiDB database before enabling the API.

- `POST /api/v1/leads` accepts leads from website, property portals, WhatsApp, calls, walk-ins, referrals, social lead forms, CSV imports, API partners and AI voice agents.
- `GET /api/v1/leads` lists organisation-scoped leads; optional filters: `status` and `requirement_type=SALE|RENTAL|GENERAL`.
- Lead identity validation requires a lead name OR a valid 7–15 digit mobile number.
- Exact normalised mobile/email matches reuse one lead record and append a source record. If mobile and email point to different leads, the API returns HTTP 409 for manual review rather than merging people.
- A repeated `source_code + external_reference` is idempotently rejected as a duplicate intake.
- Each lead may retain multiple acquisition-source records in `re_lead_sources`.
- Lead intake does not automatically create a deal. Deal conversion remains a separate operation requiring a valid property, employee, agent and first workflow stage; prerequisite-instance generation must be integrated before conversion is considered complete.
- All endpoints require the existing backend bearer token and `x-organization-id`. The organisation ID must be authorised by the trusted caller.
