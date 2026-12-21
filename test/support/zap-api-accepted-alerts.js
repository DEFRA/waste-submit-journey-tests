// High and Medium ZAP alerts on waste-submit-reg-packaging-api that the team has looked at and accepted, so they don't
// fail the API scan (test/security/zap-api-scan.spec.js). The frontend's are in zap-accepted-alerts.js. Empty means
// every one fails. Accept an alert only when it's a false positive or the risk has been accepted, and say who decided:
//
//   {
//     pluginId: 10038,                                 // the ZAP rule, from the failure message or the report
//     urls: /\/packaging\/submissions\/[^/]+$/,        // optional: only these URLs; leave out to accept the rule everywhere
//     reason: 'Why this is safe to ignore',            // the evidence for the decision
//     ticket: 'SUB-123'                                // where it was decided, or the ticket that fixes it
//   }
//
// The URLs are the API's as ZAP reaches it on the compose network (https://api-tls:8443/...), so match the path. A
// Low or Informational alert never fails the run, so it doesn't need an entry here. Remove an entry once its ticket is
// done, so the scan checks that again.
const acceptedApiAlerts = []

export { acceptedApiAlerts }
