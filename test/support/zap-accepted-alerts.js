// High and Medium ZAP alerts the team has looked at and accepted, so they don't fail the run. Empty means every one
// fails. Accept an alert only when it's a false positive or the risk has been accepted, and say who decided:
//
//   {
//     pluginId: 10038,                      // the ZAP rule, from the failure message or the report
//     urls: /\/cookies$/,                   // optional: only these URLs; leave out to accept the rule everywhere
//     reason: 'Why this is safe to ignore', // the evidence for the decision
//     ticket: 'SUB-123'                     // where it was decided, or the ticket that fixes it
//   }
//
// A Low or Informational alert never fails the run, so it doesn't need an entry here. Remove an entry once its ticket
// is done, so the scan checks that again.
const acceptedAlerts = [
  {
    pluginId: 10202, // Absence of Anti-CSRF Tokens
    urls: /\/report-packaging-data\/packaging-report-upload\?/,
    reason:
      "The upload form posts the file to the CDP uploader, not to the frontend, so the frontend's anti-CSRF token " +
      'is left out on purpose: it would not be checked there, and would be stored by another service. The form ' +
      'posts to an address the uploader issues for that one showing of the page, which another site cannot guess, ' +
      "and the uploader does not use the frontend's session cookie. Accepted by the team under SUB-432.",
    ticket: 'SUB-432'
  }
]

export { acceptedAlerts }
