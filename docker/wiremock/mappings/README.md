# WireMock mappings

A stub of [waste-submit-reg-packaging-api](https://github.com/DEFRA/waste-submit-reg-packaging-api) for the frontend in
this repo's `compose.yml`. The real API isn't in that stack, so without the stub any page that calls it shows an error
page.

| File                                     | Request                                   | Answer                                                               |
| ---------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------- |
| `describe.json`                          | `GET /describe`                           | The service's name, so the home page shows the backend as healthy    |
| `packaging-submission-period-tiles.json` | `GET /submission-periods/packaging-tiles` | One open period, January to June 2026, holding data period `2026-H1` |

- The stub answers whoever asks and whatever the query string: it doesn't check the API key, the submitter type or the
  producer size.
- `isOpen` is fixed, so the tests don't depend on the date.
- **Keep these in step with the API.** Each answer is a copy of what the API returns, with the same fields. When the
  API's response changes, or the frontend calls another endpoint, change or add a mapping here.

The format is [WireMock.Net's](https://github.com/wiremock/WireMock.Net/wiki/Mapping-Model), as in the Manage
Obligations frontend's integration tests. The real frontend-to-API path is tested when the suite runs against a
deployed environment.
