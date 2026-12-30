# waste-submit-journey-tests

Playwright journey tests for Submit Data's CDP frontend, `waste-submit-reg-packaging-fe`, run by the CDP Portal against
dev, test and perf-test.

- [Setup](#setup)
- [Running the tests](#running-the-tests)
  - [Signing in](#signing-in)
  - [Against the local Docker setup](#against-the-local-docker-setup)
  - [Against a CDP environment](#against-a-cdp-environment)
  - [Options](#options)
- [Profiles](#profiles)
- [Clean-up](#clean-up)
- [API checks](#api-checks)
- [Cross-browser (BrowserStack)](#cross-browser-browserstack)
- [Accessibility](#accessibility)
- [Security (OWASP ZAP)](#security-owasp-zap)
  - [When it runs](#when-it-runs)
  - [Running it locally](#running-it-locally)
  - [When it fails](#when-it-fails)
  - [Active scan](#active-scan)
  - [Active scan of perf-test](#active-scan-of-perf-test)
  - [What it doesn't cover](#what-it-doesnt-cover)
- [Targeted security checks](#targeted-security-checks)
  - [Known gaps](#known-gaps)
  - [Against the B2C stub](#against-the-b2c-stub)
- [On CDP](#on-cdp)
- [On GitHub](#on-github)
  - [The backend API is a stub](#the-backend-api-is-a-stub)
- [Licence](#licence)

## Setup

Node.js `>= v24` (`nvm use` picks up `.nvmrc`). Then:

```bash
npm install
npm run install:browsers   # Playwright's Chromium
```

## Running the tests

Where the tests go is set by environment variables, checked in this order:

| Set                        | Tests run against                                                         |
| -------------------------- | ------------------------------------------------------------------------- |
| `FRONTEND_URL`             | that URL                                                                  |
| `ENVIRONMENT` (e.g. `dev`) | `https://waste-submit-reg-packaging-fe.<ENVIRONMENT>.cdp-int.defra.cloud` |
| neither                    | `http://localhost:8019`, the local Docker setup                           |

### Signing in

Every page except `/health` and `/cookies` needs sign-in, through Azure AD B2C. Before the tests, the `sign-in` project
(`test/auth/sign-in.setup.js`) signs a test user in once and saves the browser's cookies in `playwright/.auth/`; each test starts from them, so it's already signed in. Where a test isn't signed in, eg. in the
cross-browser run, which has no `sign-in` project, the page objects sign in when the frontend sends them to B2C.

The test user's details come from environment variables, the same names as
[waste-obligations-journey-tests](https://github.com/DEFRA/waste-obligations-journey-tests), so one account and one
set of secrets can serve both suites:

| Variable                                          | Needed by                                          | What                              |
| ------------------------------------------------- | -------------------------------------------------- | --------------------------------- |
| `EPR_USER_EMAIL`                                  | the tests, everywhere                              | the B2C test user's email address |
| `EPR_USER_PASSWORD`                               | the tests, everywhere                              | the B2C test user's password      |
| `WASTE_SUBMIT_REG_PACKAGING_FE_B2C_CLIENT_SECRET` | this repo's `compose.yml` (the frontend it starts) | the frontend's B2C client secret  |

The test user has to belong to one organisation, and
[waste-submit-stubs](https://github.com/DEFRA/waste-submit-stubs#waste-organisations) has to know its reference number:
the frontend looks the organisation up there, and shows "Forbidden" on the report packaging data pages otherwise.

Set them in your shell, never in a file in this repository: it's public. Test traces and reports can contain the
values filled in on B2C's sign-in page, so handle them accordingly.

```bash
export EPR_USER_EMAIL=… EPR_USER_PASSWORD=…
```

The frontend in this repo's `compose.yml` signs in with the `AZDCUSPOC2` B2C test tenant, using the frontend's app
registration there. The only local redirect URI that registration allows is `https://localhost:3000/signin-oidc`, so
`compose.yml` serves the frontend there, over HTTPS (see [Running it locally](#running-it-locally)). B2C rejects any
other local address with `AADB2C90006` (`redirect_uri_mismatch`) and sends the browser to that one instead.

### Against the local Docker setup

The frontend runs in [epr-local-environment](https://github.com/DEFRA/epr-local-environment), `submit-data` profile,
on http://localhost:8019.

1. Start it, from your epr-local-environment clone:

   ```bash
   docker compose --profile submit-data up -d --wait
   ```

   It pulls `defradigital/waste-submit-reg-packaging-fe:latest`; set `WASTE_SUBMIT_REG_PACKAGING_FE=<version>` to run
   another version.

2. Run the tests, from this repo:

   ```bash
   npm test
   ```

3. Stop it when you're done, from epr-local-environment (this leaves any other profiles you have running alone):

   ```bash
   docker compose stop waste-submit-reg-packaging-fe
   ```

To test the frontend's own `npm run dev` instead (port 3000): `FRONTEND_URL=http://localhost:3000 npm test`.

### Against a CDP environment

Connect to the DEFRA VPN, then name the environment:

```bash
ENVIRONMENT=dev npm test
ENVIRONMENT=test npm test
```

This runs from your machine against what's deployed there (check with the CDP Portal). perf-test didn't answer from
the VPN when this was set up; run it from the Portal instead (see [On CDP](#on-cdp)).

### Options

These work with either target:

```bash
npm run test:local         # the browser visible
npm run test:local:debug   # step through in the Playwright inspector
npm run report             # build the Allure report from the last run (needs Java)
npm run test:unit          # unit tests for the test helpers (no browser or frontend needed)
```

To run the Docker image the way CDP does, security scan included, against the frontend in this repo's `compose.yml`:

```bash
docker build --platform linux/amd64 -t waste-submit-journey-tests .
docker compose up -d --wait https-proxy
docker run --rm --network container:waste-submit-journey-tests-https-proxy-1 \
  -e FRONTEND_URL=https://localhost:3000 -e EPR_USER_EMAIL -e EPR_USER_PASSWORD waste-submit-journey-tests
```

The image starts its own ZAP, so this starts the frontend and its HTTPS proxy without `compose.yml`'s `zap`, and runs
the tests in the proxy's network, where `https://localhost:3000` is the frontend (see
[Running it locally](#running-it-locally)). It ends with "failed to publish test results" locally, because only CDP
sets `RESULTS_OUTPUT_S3_PATH`.

## Profiles

The suite holds two kinds of test: the frontend journeys (browser, sign-in, security scan) and the
[API checks](#api-checks). The `PROFILE` environment variable chooses what a run does:

| `PROFILE`              | Runs                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| not set                | Everything: the frontend journeys, and the API checks where there is an API to call                          |
| `frontend`             | The frontend journeys only, through OWASP ZAP where there is one                                             |
| `api`                  | The API checks only: no browser, no sign-in, no ZAP. Fails if there is no API to call                        |
| `accessibility`        | The `@accessibility` tests only ([Accessibility](#accessibility))                                            |
| `compatibility`        | The `@compat` tests on BrowserStack ([Cross-browser](#cross-browser-browserstack))                           |
| `security`             | The frontend journeys through ZAP, then ZAP's [active scan](#active-scan). Not on CDP                        |
| `security-cdp`         | The same, from the CDP Portal against perf-test only ([Active scan of perf-test](#active-scan-of-perf-test)) |
| `api-security`         | ZAP's [API scan](#api-scan), passive and active, against the API in its own compose stack. Not on CDP        |
| `api-security-passive` | The same, passive only                                                                                       |

Any other value fails the run, so a typo can't quietly run everything.

Who sets it:

| Run                                                            | Profile                | Set by                                                                                 |
| -------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| Pull request on `waste-submit-reg-packaging-fe`                | `frontend`             | The `profile` input of the `run-journey-tests` action                                  |
| After a deployment of `waste-submit-reg-packaging-fe`          | `frontend`             | The Profile field of the test run in the CDP Portal                                    |
| After a deployment of `waste-submit-reg-packaging-api`         | `api`                  | The Profile field of the test run in the CDP Portal                                    |
| Weekday nights on `main`, and by hand on any branch, on GitHub | `security`             | `.github/workflows/security-scan.yml` here, or the frontend's own one for its branches |
| By hand, from the Portal, against perf-test only               | `security-cdp`         | The Portal's Profile field ([Active scan of perf-test](#active-scan-of-perf-test))     |
| Pull request on `waste-submit-reg-packaging-api`               | `api-security-passive` | The `profile` input of the `run-api-scan` action ([API scan](#api-scan))               |
| Nightly on the API's `main`, and by hand on any API branch     | `api-security`         | The `profile` input of the `run-api-scan` action ([API scan](#api-scan))               |
| By hand, from the Portal or your machine                       | any                    | The Portal's Profile field, or `PROFILE=api npm test`                                  |

`npm run test:frontend` and `npm run test:api` set it for you. `playwright.config.js` reads it
(`test/support/profile.js`) to choose the Playwright projects; `entrypoint.sh` reads it to decide whether to start ZAP.

## Clean-up

Before the frontend journeys, the `clean-up` project (`test/clean-up/submissions.setup.js`) deletes the test user's
organisation's packaging submissions, for every period, so each run starts with none. It calls the API's test-only
`DELETE /admin/packaging/submissions/{referenceNumber}`, which exists only in local, dev, test and perf-test.

Each test that submits packaging data deletes them again, before and after itself. Submitting can't be undone, and
nothing more can be uploaded for a submitted period, so without that every later upload test would fail. Such a test is a
`submittingTest` (`test/support/submitting.js`), not a `test`.

**If the first clean-up fails, the journeys don't run and the run fails**, because their results would depend on what an earlier run
left. A server error is tried once more first.

It runs with every profile that runs the frontend journeys, except `compatibility`, which has no setup projects and
uploads nothing. It needs a real API, so it runs only where one is named:

| Set                                            | Clean-up                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------- |
| `ENVIRONMENT`, as the CDP Portal does          | Through that environment's API                                        |
| `API_URL`                                      | Through that API                                                      |
| neither, as on GitHub, where the API is a stub | None: the stub keeps no submissions                                   |
| `FRONTEND_URL` with no `API_URL`               | None: that frontend's submissions may not be in the environment's API |
| `KEEP_SUBMISSIONS=true`                        | None, wherever the run is                                             |

Where there is none, the tests that submit are skipped, except in `compose.yml`, whose stub keeps nothing.

- **It needs an API client with the `write` scope**, in `API_CLIENT_ID` and `API_CLIENT_SECRET`, as the
  [API checks](#api-checks) do. So the `frontend` and `accessibility` profiles need them on CDP too.
- **The organisation is `165282`**, POP QUEST LTD, the test user's. If the test user changes, set
  `EPR_USER_ORGANISATION` to the new one's 6-digit reference number.
- **It deletes everyone's submissions for that organisation.** Testers in dev, test and perf-test: use another
  [test organisation](https://github.com/DEFRA/waste-submit-stubs#waste-organisations). For the same reason, don't run the
  suite twice at once in one environment.

With the frontend and the API both running locally, here on epr-local-environment's ports, where the `Developer` client
can delete:

```bash
FRONTEND_URL=http://localhost:8020 API_URL=http://localhost:8019 API_CLIENT_ID=Developer API_CLIENT_SECRET=developer-pwd npm run test:frontend
```

## API checks

`test/api` checks the backend, `waste-submit-reg-packaging-api`, in a deployed environment: does every **published**
endpoint answer, with the shape its OpenAPI contract promises? It is the `api` Playwright project: no browser, no
sign-in, and it calls the API directly rather than through ZAP.

What it checks:

- `/health` answers without credentials.
- Every published endpoint refuses a call without credentials with a 401. The API has no
  fallback policy, so each endpoint opts in and each is checked.
- Bad credentials are refused the same way: an unknown client ID, an empty secret, a value that isn't base64, another
  scheme, and the real client ID with a wrong secret (skipped when `API_CLIENT_ID` isn't set).
- An unpublished endpoint is a 404 (CDP environments only: locally they are switched on).
- Each published endpoint returns 200 and the expected fields.

What doesn't belong here: business rules, validation in depth, and assertions on specific data. The data differs
by environment and the visible submission periods by date; the rules are tested in the API's own repository on every
pull request (see "Testing" in its `CLAUDE.md`). When an endpoint is published, add one check for it here, and add it
to `PUBLISHED_ENDPOINTS` in the credentials checks.

The project runs with no profile or with the `api` profile ([Profiles](#profiles)), and only where there is an API to
call:

| Set                        | API checks run against                                                     |
| -------------------------- | -------------------------------------------------------------------------- |
| `API_URL`                  | that URL                                                                   |
| `ENVIRONMENT` (e.g. `dev`) | `https://waste-submit-reg-packaging-api.<ENVIRONMENT>.cdp-int.defra.cloud` |
| neither                    | they don't run                                                             |

They need an API key client of the API with the `read` scope, in `API_CLIENT_ID` and `API_CLIENT_SECRET` (the same
names as waste-submit-performance-tests). Without them the run fails, rather than skipping the checks.

The packaging file upload endpoints are published too, but aren't checked here: calling them writes to the
environment's database, and these checks only read. The upload test in `test/specs/pages.spec.js` covers them
through the frontend.

On CDP the suite calls as its own client, `JourneyTests`, set up per environment (dev, test and perf-test):

1. In the CDP Portal, on the API's secrets: `Acl__Clients__JourneyTests__Secret`, a new random value. Do this first:
   the API won't start with a client that has no secret.
2. In cdp-app-config, for the API: `Acl__Clients__JourneyTests__Type=ApiKey`,
   `Acl__Clients__JourneyTests__Scopes__0=read` and, for the [clean-up](#clean-up),
   `Acl__Clients__JourneyTests__Scopes__1=write`. Redeploy the API so it picks the client up.
3. In cdp-app-config, for this suite: `API_CLIENT_ID=JourneyTests`. In the CDP Portal, on this suite's secrets:
   `API_CLIENT_SECRET`, the same value as step 1.

Against an API running locally (`dotnet run`, with its `Developer` client):

```bash
PROFILE=api API_URL=http://localhost:8085 API_CLIENT_ID=Developer API_CLIENT_SECRET=developer-pwd npm test
```

Against a deployed API from your machine, through the CDP gateway: connect the AWS OpenVPN, and set `CDP_API_KEY` to a
Developer API key for that environment, from your CDP Portal profile. The suite sends it as the gateway's `x-api-key`
header. `API_CLIENT_ID` and `API_CLIENT_SECRET` must be a client the API accepts in that environment. Set
`ENVIRONMENT` too, so the checks use that environment's known submitters and check an unpublished endpoint is a 404:

```bash
export CDP_API_KEY=… API_CLIENT_ID=… API_CLIENT_SECRET=…
PROFILE=api ENVIRONMENT=test API_URL=https://ephemeral-protected.api.test.cdp-int.defra.cloud/waste-submit-reg-packaging-api npm test
```

A `403` from every check means the gateway rejected the key; a `401` from the checks that sign in means the API
rejected the client. Keep the key in your shell, not a file here, and treat test traces and reports as containing it.
On CDP the suite calls the API directly, so leave `CDP_API_KEY` unset there.

The producer material totals checks need the API's upstream, epr-common-data-api, so they fail locally unless one is
running. `PACKAGING_YEAR` (default 2025) picks the year they ask for.

They cover every producer material totals case in the API's Postman collection, which no pipeline runs:

- The response shape for all submitters, and for one submitter of each kind. Each one-submitter answer must match
  what `producer-material-totals-by-submitter` says for that submitter: the same producers, events and totals.
  - A direct registrant returns only itself.
  - A compliance scheme returns more than one member, each once, and never itself.
  - A holding company returns itself and at least one subsidiary.
  - A submitter with a joiner or leaver returns at least one event.
- No producers (200 and an empty list): a scheme member asked for by its own ID, an unknown organisation, and a year
  with no data (2099), for one submitter and by submitter. The OpenAPI contract says an unknown organisation is a
  404, but epr-common-data-api can't tell it apart from one with nothing approved; the check follows what the API does.
- 404 when the route doesn't match: an organisation ID that isn't a GUID, or a year that isn't a number.

Which organisations they ask for:

| Set                                                                                                          | Organisations                                                                                                      |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `DIRECT_REGISTRANT_ID`, `COMPLIANCE_SCHEME_ID`, `HOLDING_COMPANY_ID`, `JOINER_LEAVER_ID`, `SCHEME_MEMBER_ID` | those IDs                                                                                                          |
| `ENVIRONMENT` is `dev` or `test`, year 2025                                                                  | the environment's known test organisations, in `test/support/api.js` (the same as the API's Postman collection)    |
| neither                                                                                                      | the first of each kind in the `producer-material-totals-by-submitter` response; the check fails if there isn't one |

When a known organisation's data changes, update its ID in `test/support/api.js` and in the API's Postman collection.

## Cross-browser (BrowserStack)

The `compatibility` profile runs the tests tagged `@compat` in real browsers on BrowserStack Automate:

| Platform   | Browser                               |
| ---------- | ------------------------------------- |
| Windows 11 | Chrome (latest)                       |
| Windows 11 | Edge (latest)                         |
| Windows 11 | Firefox (Playwright's build)          |
| macOS      | Safari's engine (Playwright's WebKit) |

The browsers are the `platforms` in `browserstack.yml`; to add one, add a platform there, not a Playwright project.
To put a test in the cross-browser run, tag it: `test('…', { tag: '@compat' }, async ({ page }) => …)`. Browser tests
only: the run doesn't go through CDP's proxy, so an API-only test like the health check stays out of it.

You need the team's BrowserStack service account (see CDP's
[BrowserStack guide](https://portal.cdp-int.defra.cloud/documentation/how-to/testing/browserstack-from-portal.md) for
how to get one). Never use a personal BrowserStack login in automated tests, and never commit the credentials: this
repository is public.

**From the CDP Portal:**

1. Once: on the test suite's page, Secrets tab, add `BROWSERSTACK_USER` and `BROWSERSTACK_KEY`.
2. Run the suite with Profile `compatibility`. The entrypoint then runs `npm run test:compatibility` instead of
   `npm test`.

**From your machine,** against the local Docker setup or a CDP environment, as in
[Running the tests](#running-the-tests):

```bash
export BROWSERSTACK_USER=… BROWSERSTACK_KEY=…   # from the service account; never commit them
npm run test:compatibility                      # the local Docker setup
ENVIRONMENT=dev npm run test:compatibility      # a CDP environment (VPN)
```

`browserstack.yml` turns on the BrowserStack Local tunnel, which lets BrowserStack's browsers reach hosts that aren't
on the internet: your local frontend or the CDP environments. Watch the runs, with video, on the
[BrowserStack Automate dashboard](https://automate.browserstack.com/); Playwright traces aren't recorded there.

## Accessibility

`test/specs/accessibility.spec.js` opens each page, and each state of it a user can reach (the cookie banner before
and after accepting, the cookies page after saving, page not found), and scans it with
[axe-core](https://github.com/dequelabs/axe-core) through `@axe-core/playwright`. The scan checks
**WCAG 2.2 AA**, the standard the
[EPR Test Strategy](https://eaflood.atlassian.net/wiki/spaces/EDIA/pages/6626740224/EPR+Test+Strategy) sets as a
deployment-blocking check, so any violation fails the test. Each test attaches axe's results to the Allure report,
including the checks axe couldn't decide (`incomplete`), which need a person to look at.

The "checking packaging data file" page is scanned without axe's `meta-refresh` rule: its meta refresh is a WCAG
2.2.1 failure accepted under SUB-432.

The tests are tagged `@accessibility` and run with the rest of `npm test`, so they also run on every frontend pull
request (see [On GitHub](#on-github)). To run them alone, locally or with Profile `accessibility` in the Portal:

```bash
npm run test:accessibility
```

To cover a new page, add a test there that reaches it through the page objects, checks it's on the right page, then
calls `expectNoAccessibilityViolations(page)` from `#support/accessibility.js`.

axe finds only some accessibility issues. The manual checks in the EPR
[Accessibility testing guidance](https://eaflood.atlassian.net/wiki/spaces/EDIA/pages/6270353488/Accessibility+testing)
(keyboard navigation, 200-300% zoom, dark and high contrast modes, read aloud) still apply to each change. The Submit
Data team's `/a11y-scenarios` Claude Code skill ([epr-submit-data](https://github.com/DEFRA/epr-submit-data)) lists
the manual checks a page needs for the WCAG 2.2 AA criteria axe can't check, and logs the results.

## Security (OWASP ZAP)

The [EPR Test Strategy](https://eaflood.atlassian.net/wiki/spaces/EDIA/pages/6626740224/EPR+Test+Strategy) names
OWASP ZAP for dynamic security testing (DAST). The journey tests' traffic goes through [ZAP](https://www.zaproxy.org/)
as a proxy, and ZAP's passive scan checks every request and response they make: security headers such as the Content
Security Policy, cookie flags, anti-CSRF tokens on forms, information leaks. A passive scan only reads the traffic and
sends nothing of its own, so it's safe against a shared environment.

The run fails on any **High** or **Medium** alert for the frontend (ZAP has no Critical), the same policy as the other
EPR journey-test suites. Low and Informational alerts are on the report but don't fail it. Alerts for other hosts, such
as Google Analytics, aren't ours to fix, so they're left out.

When `ZAP_URL` is set, `playwright.config.js` sends the browser's traffic through ZAP and adds two projects around the
journey tests, both in `test/security/`:

| Project      | Runs                          | Does                                                                                                                                                                                                     |
| ------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `zap-setup`  | before the tests              | Fails fast if ZAP isn't there, starts a new ZAP session and names the frontend's anti-CSRF field (`crumb`) so ZAP recognises it                                                                          |
| `zap-alerts` | after the tests, pass or fail | Waits for the passive scan to finish, then fails on any High or Medium alert not in `test/support/zap-accepted-alerts.js`. Also fails if no traffic went through ZAP, since then the scan proved nothing |

`zap-alerts` attaches ZAP's HTML report and a summary of the alerts to the Allure report, and saves both in
`zap-report/` (`zap-report.html`, `zap-alerts.json`).

ZAP only sees the pages the tests reach. `test/specs/pages.spec.js` goes to every page and form the frontend has
(about, cookies, saving cookie settings, the banner's accept and reject, page not found, and the report packaging
data journey: the periods, the start page in English and Welsh, the upload page, files that fail validation, and a file
uploaded, checked and downloaded from check your upload, then submitted), so the security run covers
them without the `@accessibility` tests. **When the frontend gets a new page or form, add a test for it there**, or
ZAP never scans it.

### When it runs

| Where                                                                                                                                     | How                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Every pull request on `waste-submit-reg-packaging-fe`, before it merges                                                                   | The `run-journey-tests` action runs the `frontend` profile, accessibility included, through ZAP (`ZAP_URL` set, `npm test`) against the PR's image, with ZAP from `compose.yml`. The ZAP report is the `zap-report` artifact on the workflow run |
| The CDP Portal's default run (no Profile) and its `frontend` profile: run by hand, or automatically after each deployment of the frontend | `entrypoint.sh` starts the ZAP bundled in the image (pinned in the `Dockerfile`) and chains it to the platform proxy, then runs `npm test` through it. The ZAP report is attached to the Allure report                                           |
| Your machine                                                                                                                              | `npm run test:security` ([below](#running-it-locally))                                                                                                                                                                                           |

The `api`, `accessibility` and `compatibility` profiles don't go through ZAP.

### Running it locally

ZAP runs in Docker, from this repo's `compose.yml`, along with the frontend and what it needs. The frontend is at
`https://localhost:3000`, so stop anything else on port 3000 first: epr-local-environment's `waste-packaging-regulators-fe`
(regulator profile), or the frontend's own `npm run dev`.

```bash
docker compose up -d --wait   # the frontend and its HTTPS proxy, ZAP, waste-submit-stubs, Redis, MongoDB, Floci
npm run test:security         # the journey tests (not @accessibility) through ZAP, then the alert check
docker compose down           # when you're done
```

`npm run test:security` leaves out the `@accessibility` tests. It sets `ZAP_URL=http://localhost:8080` and, unless you
set `FRONTEND_URL`, goes to `https://localhost:3000`. That address takes three pieces in `compose.yml`:

- **Sign-in.** It's the only local redirect URI B2C allows for the frontend (see [Signing in](#signing-in)), and it's
  `https`. The frontend only serves `http`, so `https-proxy` (Caddy, `docker/https-proxy/Caddyfile`) serves it over
  HTTPS with its own certificate, which the browser and ZAP don't check. The frontend has `AUTH_COOKIE_SECURE=true`,
  so it tells B2C to send the browser back to `https://`, and its cookies are `Secure`, as on CDP.
- **ZAP.** The browser hands every URL to ZAP, and to ZAP in its own container `localhost` would be itself. So `zap`
  shares `https-proxy`'s network (`network_mode`), where `localhost:3000` is the proxy. That's why ZAP's port is
  published on `https-proxy`.
- **No other port.** The frontend itself isn't published: sign-in only works through `https://localhost:3000`.

Without ZAP, run the same tests against it with `FRONTEND_URL=https://localhost:3000 npm test`.

Open `zap-report/zap-report.html` for the detail of each alert. Leaving ZAP running is fine: each run starts a new
session.

### When it fails

The failure lists each alert: risk, the ZAP rule's name and id, and the URLs. The ZAP report says why ZAP raised it,
the evidence and the fix.

1. **A real issue:** fix it in the frontend, or raise a ticket for it.
2. **A false positive, or a risk the team accepts:** add it to `test/support/zap-accepted-alerts.js` with the rule's
   id, the reason, and the ticket where it was decided. Limit it to the URLs it applies to (`urls`) where you can, so
   the same problem on a new page still fails. Prefer teaching ZAP over accepting an alert where ZAP allows it, as
   `zap-setup` does for the `crumb` field.

### Active scan

The passive scan only reads the traffic. ZAP's **active scan** sends requests of its own: it replays each request the
journeys made with attack values in its query string and form fields, to show whether a page can be exploited
(reflected cross-site scripting, injection, open redirects, path traversal and the rest of ZAP's default scan policy).
It sends thousands of requests and submits forms, so it runs against the frontend in `compose.yml` (the `security`
profile), signed in through the [B2C stub](#against-the-b2c-stub), with waste-submit-stubs as the API and the uploader.
The only CDP environment it may attack is perf-test, by hand, with its own profile
([Active scan of perf-test](#active-scan-of-perf-test)). The `security` profile refuses to run when `ENVIRONMENT` is
set, and the `run-journey-tests` action refuses it without `b2c: stub`.

| Where                                  | How                                                                                                                                                   |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Weekday nights at 02:00 UTC, on `main` | `.github/workflows/security-scan.yml` (ZAP Active Scan of the Frontend), against the frontend's latest image                                          |
| By hand, on a branch of this repo      | Run that workflow on the branch from the Actions tab: it uses the branch's tests and action. Its input takes a frontend image tag (default latest)    |
| By hand, on a branch of the frontend   | The frontend's own ZAP Active Scan workflow builds the branch's image and runs this profile, with this repo's branch of the same name if there is one |
| Your machine                           | `npm run test:security:active` ([below](#running-the-active-scan-locally))                                                                            |

Pull requests and the CDP Portal's runs after a deployment don't run it: they stay on the passive scan.

In the `security` and `security-cdp` profiles, `zap-active-scan` (`test/security/zap-active-scan.teardown.js`) takes `zap-alerts`' place
after the journey tests, pass or fail:

1. **Signs in again** through ZAP in a browser of its own, and uploads a file, so the pages that need an upload in the
   session have one. A journey may have ended the session the tests share, and the scan would then replay a dead
   cookie. ZAP sends this session's cookies on every request it sends to the frontend (a replacer rule, removed
   afterwards).
2. **Scans the frontend's origin**, every page in ZAP's history, except what it must never request: `/sign-out` and
   `/signin-oidc` (they would end or replace its session), `/demo/` (the CDP template's demo pages) and
   `/upload-and-scan/` (the CDP uploader's address, here the stub of it). ZAP's anti-CSRF handling fetches a fresh
   `crumb` for each form it attacks. In these profiles `zap-setup` also keeps those pages out of ZAP's history from the
   start: ZAP fetches the fresh `crumb` from the page it last saw the token on, whatever the scan excludes, and with
   the sign-in error page as that page the form attacks were refused before reaching the form.
3. **Fails the run** when:
   - the scan didn't finish within **30 minutes** (**60** on perf-test): it's stopped, and hasn't attacked every page
   - any page under `/report-packaging-data` the journeys reached got no attack request
   - any attack request was answered with the redirect to sign in: the scan lost its session, so it didn't test what a
     signed-in user can reach
   - the scan requested an excluded page
   - ZAP raised a High or Medium alert on the frontend, from either scan, that isn't in
     `test/support/zap-accepted-alerts.js`: one list for both scans, handled as in [When it fails](#when-it-fails)

`zap-report/zap-alerts.json` holds what the scan did under `activeScan`: whether it finished, how many requests it
sent, each report page with its number of attack requests, and any problems. With `zap-report.html`, it's the
`zap-report-security` artifact of the run, pass or fail.

#### Running the active scan locally

```bash
COMPOSE_FILE=compose.yml:compose.b2c-stub.yml WASTE_SUBMIT_REG_PACKAGING_FE_B2C_CLIENT_SECRET=unused docker compose up -d --wait
B2C_STUB=true EPR_USER_EMAIL=test+directproducer@ee.com EPR_USER_PASSWORD=any-password npm run test:security:active
COMPOSE_FILE=compose.yml:compose.b2c-stub.yml WASTE_SUBMIT_REG_PACKAGING_FE_B2C_CLIENT_SECRET=unused docker compose down
```

It takes the journeys' time plus up to 30 minutes.

#### ZAP's memory

ZAP's DOM-based cross-site scripting rule (40026) drives a headless Firefox for each request the scan sends at once,
about 0.4 GiB each. Left to itself, ZAP sends twice the machine's cores at once: 24 browsers on a 12-core laptop filled
a 12 GiB Docker VM and ZAP was killed. So the scan always sends **8** at once (`activeScanThreads` in
`test/support/profile.js`), on any machine and on perf-test, where it also limits the load. Locally that peaks at about
6 GiB, and it finished in under 5 minutes. `ZAP_ACTIVE_SCAN_THREADS` (1 to 24) changes it for a run.

`compose.yml` limits ZAP's container to 7 GiB, so a runaway can't take the frontend and the rest of the stack with it.
Give Docker at least 10 GiB. If ZAP is stopped part-way through a scan, the next run's setup removes the signed-in
session the scan left in ZAP.

### Active scan of perf-test

The `security-cdp` profile runs the same journeys and [active scan](#active-scan) from the CDP Portal against the
frontend deployed in **perf-test**, through CDP's ingress and with its real settings. `test/support/profile.js` refuses
it with any other `ENVIRONMENT` (prod included) or none. It isn't scheduled and never runs after a deployment: start it
by hand, in the Portal's test suite Run form, with Environment **perf-test** and Profile **security-cdp**.
`entrypoint.sh` starts ZAP for it as for the passive runs, chained to the platform proxy.

What differs from the `security` profile:

- **Sign-in is the real B2C test tenant,** with the test user from the Portal's secrets, once for the journeys and once
  for the scan's own session. The scan never requests `/signin-oidc`, so no attack traffic goes to B2C.
- **The scan may take 60 minutes,** as every request goes through the platform proxy.
- **The API, the CDP uploader and B2C are real, but they aren't what it tests:** their own tickets and teams test
  them, and the scan never attacks them directly. But the frontend calls them for the scan's requests, with the
  attack values in them, so they see far more than one user's traffic. Above all, every showing of the upload page with
  a valid period starts an upload: the frontend asks the API to start one and the uploader to `/initiate` one. A scan
  in compose.yml sends that page 650 to 1,000 requests, most of them with the period intact (the attack is on another
  parameter), so one run can start hundreds of uploads in perf-test's API and the real CDP uploader. None of them sends
  a file, but each is a record in both.
- **"Check your upload" isn't scanned.** Its form submits the period's data, which can't be undone and stops any more
  uploads for that period. The journeys submit there and delete it again, so the scan has seen a request that submits;
  leaving the page out keeps it from replaying it (`test/support/zap-active.js`). The scan in compose.yml attacks it, submit included, against the stub API.

Before you run it:

1. **Agree a time with whoever uses perf-test.** Performance test runs there would see the scan's load, and the scan
   would see theirs.
2. **Tell the teams whose services it reaches, first:** the CDP platform team (their penetration testing FAQ asks to
   be told before any security testing on the platform), who also run the CDP uploader; and the
   waste-submit-reg-packaging-api team. Say when it runs and that it will start hundreds of uploads: their logs and
   alerts will show the attack values the frontend passes on, and the uploads it leaves.
3. **Check what else on the frontend writes data the scan could repeat.** Today that's the cookie settings (the
   user's own cookie), starting an upload (above) and the submit on "Check your upload", which is excluded. When a new
   page that writes data arrives, decide whether the scan may attack it on perf-test before running this profile, and
   add it to `PERF_TEST_EXCLUDED_PATHS` in `test/support/zap-active.js` if not.

Alerts are judged as in the other runs, with the same accepted-alerts file. The ZAP report and `zap-alerts.json` are
attached to the run's Allure report.

### API scan

ZAP's scan of `waste-submit-reg-packaging-api` (SUB-485). The frontend's scan can't see the API: the frontend calls it
from its server, so those calls never pass through ZAP. This one scans the API's
[v1 OpenAPI document](https://github.com/DEFRA/waste-submit-reg-packaging-api#the-openapi-contract-for-frontends)
directly: ZAP sends a request to each published operation, its passive scan checks every answer, and in `api-security`
its active scan then attacks each operation with the `API-Minimal` policy, as ZAP's packaged API scan does. ZAP's
packaged scan (`zap-api-scan.py`) isn't used: ZAP is driven through its REST API (`test/support/zap.js`), with the
same policy and the same two scripts that raise alerts on 5xx responses and unexpected content types.

It runs only against the API in **its own Docker Compose stack**, started by the API repository's
[ZAP API Scan workflow](https://github.com/DEFRA/waste-submit-reg-packaging-api/blob/main/.github/workflows/zap-api-scan.yml)
from the commit it's testing, never a CDP environment: the full scan creates submissions and sends thousands of
requests. `test/support/profile.js` refuses the profiles with `ENVIRONMENT` set, and any address that isn't a
compose service name or localhost: the one ZAP scans (`ZAP_API_TARGET`) and the ones the setup writes through
(`API_URL`, `S3_URL`).

| When                                                   | Profile                | Scan               |
| ------------------------------------------------------ | ---------------------- | ------------------ |
| Every pull request to the API's `main`                 | `api-security-passive` | Passive            |
| Nightly on the API's `main`, and by hand on any branch | `api-security`         | Passive and active |

`test/security/zap-api-scan.spec.js` does it in one test:

1. **Setup** (`test/support/zap-api-setup.js`): makes the data the operations need, through the API as the frontend and
   the CDP uploader would: a packaging submission with a synthetic file uploaded, stored in the stack's S3 emulator and
   checked, and a submitter with 2023 producer material totals (waste-submit-stubs' fixture year). Then writes a copy of
   the API's OpenAPI document with those ids, the callback token and the `X-User-*` headers as the examples ZAP's import
   uses, so ZAP's requests reach the code behind each operation rather than a 404.
2. **Scan:** imports that copy, with the API key on every request (a ZAP replacer rule) and ZAP's response timeout
   raised from 20 to 120 seconds. In `api-security`, then the active scan, up to 30 minutes.
3. **Judge**, pass or fail saving `zap-report/` (`zap-report.html`, `zap-alerts.json`):
   - any **High** or **Medium** alert not in `test/support/zap-api-accepted-alerts.js` fails, naming its rule, risk and
     URLs. That file is the API's, apart from the frontend's `zap-accepted-alerts.js`, and works the same way: an entry
     limited to some URLs still fails on any other URL.
   - every operation in the v1 document must get a response other than 401, and the run at least one 2xx
     (`test/support/zap-api.js`), so a scan that didn't authenticate, or never reached an operation, can't pass with no
     alerts. `zap-alerts.json` has each operation's requests by status under `coverage`.

The API repository's workflow calls it as an action, pinned to a release of this repository; the action runs its own
copy of these tests at that release, so the API's checkout is left alone:

```yaml
- uses: DEFRA/waste-submit-journey-tests/run-api-scan@<release tag>
  with:
    profile: api-security
    api-client-id: ZapScanner # compose.zap.yml's client: synthetic, only in that stack
    api-client-secret: zap-scanner-pwd
```

It starts ZAP from `compose.api-scan.yml` on the API stack's Docker network, and uploads the report as
`zap-api-report-<profile>`. ZAP reaches the API over HTTPS, through the TLS proxy the API's `compose.zap.yml` puts in
front of it (`ZAP_API_TARGET`, `https://api-tls:8443`), as CDP serves the API over HTTPS; every URL in the report uses
it. Over plain HTTP, ZAP raises the API key (HTTP Basic) as a High alert, "Authentication Credentials Captured" (10105),
which only the compose stack would cause. The setup reaches the API on the port compose publishes (`API_URL`,
`http://localhost:8085`).

#### Running the API scan locally

In a clone of `waste-submit-reg-packaging-api`, start its stack:

```bash
docker compose -f compose.yml -f compose.zap.yml up --build --wait -d
```

Then here:

```bash
mkdir -p zap-api-work
API_NETWORK=waste-submit-reg-packaging-api_cdp-tenant docker compose -f compose.api-scan.yml up -d --wait
API_CLIENT_ID=ZapScanner API_CLIENT_SECRET=zap-scanner-pwd npm run test:security:api
```

`PROFILE=api-security-passive` in front of the last command runs the passive scan alone. ZAP reads the scan's copy of
the document from `zap-api-work/`, which it mounts when it starts: don't delete the folder while ZAP is running.
Each run uses up one of the stack's submission periods (ZAP's import submits the setup's submission); after a few runs
the setup says so, and `docker compose -f compose.yml -f compose.zap.yml down -v` in the API's clone starts it afresh.

### What it doesn't cover

- **Active scanning of dev, test or prod:** it would change data that other teams test with, or real data. The
  [active scan](#active-scan) runs against `compose.yml`, or perf-test by hand.
- **The CDP uploader and B2C themselves:** their own teams test them. The API has its own [API scan](#api-scan).
- **Authorisation:** whether one organisation's user can reach another's data. ZAP can't find that; it needs scripted
  tests.
- **Pages the journey tests don't reach.** Alerts for B2C's own sign-in pages are left out with the other hosts'.
- **What only a request built for it can show:** how sign-in is set up, where redirects can go, and the session's
  lifecycle. The [targeted security checks](#targeted-security-checks) cover those.
- **Static analysis (SAST) and dependency scanning,** the Test Strategy's other security checks, belong in the
  frontend's own pipeline, not here.

## Targeted security checks

ZAP's passive scan has no rules for OAuth or OpenID Connect, can't see a redirect it isn't sent, and can't tell
whether a session ends. `test/specs/security.spec.js` checks those directly. The tests are tagged `@security` and run
with the other journey tests, so on every frontend pull request, on CDP and with `npm run test:security`, and through
ZAP where there is one. They change no shared data: the redirect checks only change the test's own cookie consent.

| Checks                     | What they check                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| security headers           | HSTS (a year or more), `X-Frame-Options`, `X-Content-Type-Options`, a Content Security Policy that blocks framing, plugins and inline script, `Referrer-Policy`, `Permissions-Policy`, no `X-XSS-Protection` filter, and `no-store` on pages with the user's content                                                                                                                                                   |
| signed out                 | every page in `SIGNED_IN_PAGES` sends a signed-out user to sign in, even with a missing or unknown period; the session, OAuth state, anti-CSRF and consent cookies are `HttpOnly` and `SameSite`, and `Secure` over HTTPS                                                                                                                                                                                              |
| starting sign-in           | the redirect to B2C asks for a code, with `state`, PKCE (`S256`) and a `nonce`, back to this site; an error from B2C shows the error page instead of starting sign-in again (a loop)                                                                                                                                                                                                                                   |
| redirects stay on the site | the cookie banner's `returnUrl` refuses absolute, protocol-relative, backslash and tab URLs; its form refuses a post without the anti-CSRF token; signing out takes a POST; redirects and the sign-in `redirect_uri` ignore an `X-Forwarded-Prefix` header pointing at another site (absolute, protocol-relative, backslash, tab, leading space, two values), and use a valid one (not on CDP, whose proxy may set it) |
| the session                | the session ID changes on sign-in, and neither the old ID nor the signed-in one works after sign-out. It signs in through B2C itself, so it doesn't end the session the other tests share                                                                                                                                                                                                                              |
| ID tokens                  | sign-in fails when B2C returns an expired token, or one for another audience, from another issuer or with a bad signature. [B2C stub only](#against-the-b2c-stub)                                                                                                                                                                                                                                                      |

`test/support/security.js` has the helpers, unit tested in `test/unit/security.test.js` (`npm run test:unit`).

### Known gaps

A check the frontend fails today is listed in `test/support/security-known-gaps.js`, with the reason. The check is then
marked as expected to fail (Playwright's `test.fail`), so the run stays green while the gap is known, and the report
shows the reason. When the frontend is fixed, the check passes, Playwright
fails the run with "Expected to fail, but passed", and the run stays red until the entry is removed: from then on the
check guards the fix. A unit test fails if a check names a gap that isn't listed, or a listed gap no check names.

The list starts with the findings of the SUB-418 security review of the frontend (2026-12-01): no PKCE, no nonce,
ID tokens not validated, `/\` and tab redirects, sign-out by GET, and three headers.

### Against the B2C stub

A real B2C tenant only issues good ID tokens. The Azure AD B2C stub in
[waste-submit-stubs](https://github.com/DEFRA/waste-submit-stubs) can also return the bad ones and B2C's errors: it
answers with a scenario when the email address is tagged with it (`tester+id-token-expired@example.com`). Any password
signs in to it, it needs no B2C secret, and its addresses are synthetic.

Sign in as `test+directproducer@ee.com`, the stub's test direct producer. Any address signs in, but only a
[test organisation](https://github.com/DEFRA/waste-submit-stubs#waste-organisations)'s gets a token with its reference
number, and the report packaging data pages are "Forbidden" without one.

`compose.yml` already starts waste-submit-stubs, as the backend API. `compose.b2c-stub.yml` points the frontend's
sign-in at it too, and publishes its port. `B2C_STUB=true` tells the tests, which then add the ID token checks and let
the browser reach the stub:

```bash
export WASTE_SUBMIT_REG_PACKAGING_FE_B2C_CLIENT_SECRET=unused-with-the-b2c-stub  # compose.yml requires it; the stub replaces it
export COMPOSE_FILE=compose.yml:compose.b2c-stub.yml
docker compose up -d --wait
B2C_STUB=true EPR_USER_EMAIL=test+directproducer@ee.com EPR_USER_PASSWORD=any-password npm run test:security
docker compose down
```

Without ZAP, add `FRONTEND_URL=https://localhost:3000` and run `npm test`.

The frontend uses one address for B2C, for the browser's redirect and for its own call to the token endpoint, so it's
the stub's compose service name, `http://waste-submit-stubs:8085/azure-ad-b2c`. The frontend reaches it by that name,
and so does ZAP, which shares `https-proxy`'s network. A browser on your machine can't, so with `B2C_STUB=true`
`playwright.config.js` starts Chromium with `--host-resolver-rules` mapping the name to `127.0.0.1`, where the stub's
port is published. That's also why `B2C_STUB=true` must not be set with a real tenant, and must be with the stub.

On GitHub, the action's `b2c` input chooses: `tenant` (the default) or `stub` ([On GitHub](#on-github)). On CDP the
frontend signs in through the real test tenant, so the ID token checks don't run there.

## On CDP

- Every merge to `main` builds and publishes a new image (`.github/workflows/publish.yml`); the Portal always runs
  the latest build.
- Run it from the Portal: Test Suites, `waste-submit-journey-tests`, choose the environment and press Run. The Portal
  sets `ENVIRONMENT`, so the tests go to `https://waste-submit-reg-packaging-fe.<environment>.cdp-int.defra.cloud`,
  through the platform proxy (`HTTP_PROXY`).
- With no Profile the run includes the [API checks](#api-checks) of `waste-submit-reg-packaging-api` in that
  environment, so the suite needs its `JourneyTests` client set up there first. Set Profile to `frontend` or `api` to
  run one without the other ([Profiles](#profiles)).
- After a deployment: a service's Portal page, Automations, Test Runs, runs this suite whenever that service is
  deployed to the environments chosen there. Set it up twice: on the frontend's page with Profile `frontend`, and on
  the API's page with Profile `api`, so a deployment of the API runs the API checks and nothing else.
- The default run (no Profile) goes through OWASP ZAP and fails on any High or Medium security alert; see
  [Security (OWASP ZAP)](#security-owasp-zap). If ZAP doesn't start, the tests still run but the run fails.
- Pass or fail is the container's exit code (`entrypoint.sh`); the Allure report is uploaded to the Portal by
  `bin/publish-tests.sh`.

## On GitHub

GitHub can't reach CDP environments, so `.github/workflows/journey-tests.yml` runs the tests against the frontend's
Docker Hub image started from `compose.yml`, the `frontend` profile through OWASP ZAP. `compose.yml` has the frontend
and a stub of the API ([The backend API is a stub](#the-backend-api-is-a-stub)), not the API, so the API checks can't
run on GitHub: the action takes a `profile` input of `frontend` (the default) or `accessibility`, and refuses `api`. Locally: `docker compose up -d --wait` then
`ZAP_URL=http://localhost:8080 npm run test:frontend`. A service repo can run them on its pull requests with
`DEFRA/waste-submit-journey-tests/run-journey-tests@main`, passing the image tag it built as
`waste-submit-reg-packaging-fe`; `waste-submit-reg-packaging-fe` does, so its pull request check fails on a High or
Medium security alert. The action uploads the Allure report, the ZAP report and the Docker Compose logs as artifacts
(`allure-report`, `zap-report` and `docker-compose-logs`), with `-stub` on the end of each name for `b2c: stub`, so a
stub run and a tenant run can both upload them in one workflow run.

This repo's own pull request check runs them too (`.github/workflows/check-pull-request.yml`, `b2c: stub`, so no
secrets, and no Docker Hub login), with the pull request's tests and action against the frontend and the latest image of
waste-submit-stubs. The frontend is built from `waste-submit-reg-packaging-fe`'s branch with the pull request's branch
name when there is one, and is its latest image otherwise. A change here, or a stub the tests need that
waste-submit-stubs hasn't published yet, fails there before it reaches a frontend pull request.

A composite action can't read its caller's secrets, so the caller passes them in as inputs:

```yaml
- uses: DEFRA/waste-submit-journey-tests/run-journey-tests@main
  with:
    waste-submit-reg-packaging-fe: ${{ github.sha }}
    profile: frontend
    b2c-client-secret: ${{ secrets.WASTE_SUBMIT_REG_PACKAGING_FE_B2C_CLIENT_SECRET }}
    user-email: ${{ secrets.EPR_USER_EMAIL }}
    user-password: ${{ secrets.EPR_USER_PASSWORD }}
```

The `b2c` input chooses who the frontend signs in through: `tenant` (the default), the AZDCUSPOC2 test tenant, which
needs the three secrets; or `stub`, the B2C stub ([Against the B2C stub](#against-the-b2c-stub)), which needs none and
adds the ID token checks. `waste-submit-stubs` picks the stubs' image tag, in either case.

The action pulls its images anonymously. `docker-login: true` logs in to Docker Hub first, but only a runner that
Docker Hub rate-limits needs it: every image is public, and GitHub-hosted runners aren't rate-limited. The login
assumes the caller's CDP build role, so the job needs `id-token: write`, and it leaves that role's AWS session and
CDP's Docker Hub tokens in the environment of every later step, including the tests, which run third-party packages'
code. Anything but `true` or `false` fails the run.

A frontend can run both on each pull request, one proving sign-in through the real tenant and one checking what only
the stub can return. Dependabot pull requests run updated packages' code, so they don't get the secrets: the tenant job
is skipped for them. The two are separate jobs, not a matrix, because a skipped matrix job reports its unexpanded name,
and a required check of that name would never pass. A skipped job counts as passed. Each job first builds the
frontend's image from the pull request, tagged with the commit, as `waste-submit-reg-packaging-fe`'s check does:

```yaml
journey-tests-stub:
  name: Run Journey Tests (stub)
  runs-on: ubuntu-latest
  permissions:
    contents: read
  steps:
    # Check out and build the frontend's image here
    - uses: DEFRA/waste-submit-journey-tests/run-journey-tests@main
      with:
        waste-submit-reg-packaging-fe: ${{ github.sha }}
        profile: frontend
        b2c: stub

journey-tests-tenant:
  name: Run Journey Tests (tenant)
  if: github.event.pull_request.user.login != 'dependabot[bot]'
  runs-on: ubuntu-latest
  permissions:
    contents: read
  steps:
    # Check out and build the frontend's image here
    - uses: DEFRA/waste-submit-journey-tests/run-journey-tests@main
      with:
        waste-submit-reg-packaging-fe: ${{ github.sha }}
        profile: frontend
        b2c: tenant
        b2c-client-secret: ${{ secrets.WASTE_SUBMIT_REG_PACKAGING_FE_B2C_CLIENT_SECRET }}
        user-email: ${{ secrets.EPR_USER_EMAIL }}
        user-password: ${{ secrets.EPR_USER_PASSWORD }}
```

The tenant job checks who opened the pull request, not who pushed to it, so the secrets never reach a commit
Dependabot made. The same goes for anyone's fix pushed to a Dependabot branch: its tenant job is skipped too. To prove
sign-in through the real tenant on a fix like that, open your own pull request with it.

The three secrets are needed in each repository that runs the tests with `b2c: tenant`: this one, for `journey-tests.yml`, and
`waste-submit-reg-packaging-fe`. Organisation-level Actions secrets, limited to those repositories, save setting them
twice. Pull requests from forks don't get secrets, so their journey tests fail at sign-in.

To run a frontend change against changed tests before either merges, give both branches the same name. The frontend's
pull request check uses this repo's branch of that name when there is one (`journey-tests-ref`), and `main` otherwise;
this repo's pull request check builds the frontend from its branch of that name, and uses its latest image otherwise. So
both pull requests test the same pair, and both can pass before either merges.

On CDP, add `EPR_USER_EMAIL` and `EPR_USER_PASSWORD` on the test suite's page in the Portal, Secrets tab. The deployed
frontends have their own B2C settings, so the tests need nothing else there.

### The backend API is a stub

In `compose.yml` the frontend's backend API is the waste-submit-reg-packaging-api stub in
[waste-submit-stubs](https://github.com/DEFRA/waste-submit-stubs), not the API: there is no deployed API to call from
GitHub, and the real one would need its database and would answer differently as the dates pass. The stub says the
backend is healthy, and that the 2026 H1 data period is open, on any day.

The CDP uploader, which a packaging file is uploaded through, is a stub there too. `docker/https-proxy/Caddyfile`
sends `/upload-and-scan` on the frontend's address to it, as the CDP platform sends it to the real uploader. The stub
keeps no file. The API stub then says the file is being checked for three seconds, and after that is valid, or has
errors if its name is one the stubs know.

- **The upload test also runs against a deployed frontend**, where the file goes through the real CDP uploader into
  the environment's S3 bucket, and adds a packaging submission for the test user's organisation, which the next
  run's [clean-up](#clean-up) deletes. It needs the frontend's uploader and bucket settings in that environment.
- **The form sent with no file is tested here too.** The uploader stub remembers an upload whose form had no file,
  and says so when the frontend asks, as the real uploader does.
- **Files that fail validation are tested here and against a deployed frontend.** The real API reads the file; the stub
  only knows its name. So each file in `test/support/packaging-data-file.js` has a name the stubs know (waste-submit-stubs'
  README, Files that fail validation) and content that really fails. A new one needs its name added there first.
- **Submitting is tested here and against a deployed frontend**, where the tests delete what they submit
  ([Clean-up](#clean-up)).
- **What a period shows once it's submitted is only tested with a real API:** its status, its "View submission" link, and
  that nothing more can be uploaded for it. The stub remembers nothing, so those tests are skipped here.
- **Not covered here:** a file the uploader rejects, such as one with a virus. The stubs can't play that; the
  frontend's own tests cover it.

- **A page that calls a new API route needs that route stubbed first.** Until it is, the stub answers `501` and the
  page shows "Sorry, there is a problem with the service". Add the route in waste-submit-stubs (its
  `docs/adding-a-route.md`), then run the tests here.
- **The stub doesn't check the API's rules or the API key.** The real API is checked by the `api` profile on CDP
  ([Profiles](#profiles)), and by its own tests.
- **`WASTE_SUBMIT_STUBS` picks the stub's image tag** (default `latest`), as `WASTE_SUBMIT_REG_PACKAGING_FE` does the
  frontend's.

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government licence v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
