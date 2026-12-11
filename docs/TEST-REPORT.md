# SafarRent Test Report

Last verified: 2026-12-11 (verification run below) and 2026-11-15 against the local development Compose stack.

## Verification run 2026-12-11

- Focused Jest suites (`database`, `pricing`, `pakistanFeatures`, `bookingIntake`, `logger`) ran in the `api` container against the isolated `safarrent_evaluation_tests` database on the Compose replica set (`rs0`): 46/46 tests passed across 5 suites. `NODE_ENV=test` and the default mock AI provider were used.
- The suites first failed against the prebuilt shared packages baked into the container image; after `npm run build:packages` from the current source they passed. The `user`, `car`, `booking`, and `supplier` suites were not executed.
- The 20-case AI dataset ran against `POST /api/ai/parse-trip`. With no Ollama service reachable, all responses came from the deterministic rules fallback (`degraded: true`): 16/20 cases and 32/36 checks passed, median latency 17 ms. Live-model accuracy is still unmeasured.
- The intake date fallback was corrected so an explicit date without a year (for example "15 November") stays missing and flagged instead of defaulting to tomorrow; the existing `bookingIntake` test now passes unchanged.
- The customer storefront (home and search results with 26 cars at tablet width) rendered with no horizontal overflow and no console errors. The supplier console sign-in page rendered at tablet width with the role-switch control. A signed-in administrator dashboard was not verifiable in the preview because cookies are isolated per port.

## Verified in this run

- Backend, customer frontend, admin frontend, MongoDB, Redis, and Ollama containers were running; MongoDB and Ollama reported healthy.
- Backend, customer frontend, and admin TypeScript project builds passed. Customer and admin Vite production builds passed.
- Customer authentication succeeded with the local synthetic FYP account.
- Sahiwal date/location search returned one matching synthetic supplier and eight available vehicle listings for the requested dates.
- Pay-later checkout created a MongoDB booking; the authenticated customer could retrieve it and the customer booking list showed it when filtered by its supplier.
- The admin status endpoint changed that booking from pending to reserved. The demo booking was then finalized as cancelled by admin so it did not remain an active reservation.
- Customer cancellation requests are conditional on the booking's cancellation option. A request against the test booking (created without that option) returned 204; this is an expected policy gate, not a successful cancellation. A separate full cancel-request flow with the option enabled remains unverified.
- Local AI booking intake returned HTTP 200 from `ollama-local`, `degraded: false`, parsed the Sahiwal to Lahore route and requested dates, required human approval, and created an audit visible in the admin audit endpoint.
- AI city extraction is not an exact pickup/drop-off location. The admin review screen now offers matching location choices so an operator can select a real listed pickup point before approval.
- A temporary customer registration through the phone/LAN API returned HTTP 200, sign-in succeeded, and the generated smoke-test user was removed through the admin endpoint.
- The customer, admin, and backend LAN URLs returned HTTP 200 from the host. A customer-origin API request from the LAN URL passed CORS.
- Registration is responsive by layout; its date field now forces the MUI floating label to shrink so it does not overlap the date placeholder. The Google OAuth control is hidden when only the placeholder client ID is configured.
- No live payment was initiated. Local demo checkout is pay-later and does not charge a card or mobile wallet.

## Not yet verified or not available locally

- Full browser end-to-end coverage for every customer and admin screen, mobile/responsive UI, and the entire Jest suite.
- Physical-phone access and rendering has not been checked on a separate phone; the local Wi-Fi URLs and host/API behavior were checked from the development computer.
- The `user`, `car`, `booking`, and `supplier` Jest suites, replica-set concurrency tests, and live-model AI extraction accuracy (only the rules fallback was measured).
- A customer cancellation request with the cancellation option selected, followed by supplier/admin resolution.
- Production supplier identity/fleet verification, supplier-authorized pilot, and genuine inventory availability.
- JazzCash, Easypaisa, card/bank merchant onboarding, sandbox/live transactions, refunds, and reconciliation.
- Production email/SMS delivery, legal review, managed hosting, HTTPS, backups/restore, monitoring, and incident response.

Demo suppliers, cars, accounts, and generated bookings are synthetic records for the FYP demonstration. They must not be represented as verified businesses or live marketplace supply. Payment options remain setup-only unless their provider integrations and merchant accounts are configured and verified. The local Ollama model is bounded by this machine's resources and is not a hosted production availability guarantee.

No secret values are recorded in this report.
