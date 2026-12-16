import fs from 'node:fs/promises'

const REPORT_DIR = 'zap-report'

// Saves ZAP's HTML report and the summary of its alerts in zap-report/ (zap-report.html, zap-alerts.json), which the
// run-journey-tests action keeps as an artifact, and attaches both to the Allure report. Pass or fail.
async function saveZapReport(zap, summary, testInfo) {
  const html = await zap.htmlReport()
  const json = JSON.stringify(summary, null, 2)

  await fs.mkdir(REPORT_DIR, { recursive: true })
  await fs.writeFile(`${REPORT_DIR}/zap-report.html`, html)
  await fs.writeFile(`${REPORT_DIR}/zap-alerts.json`, json)
  await testInfo.attach('ZAP report', { contentType: 'text/html', body: html })
  await testInfo.attach('ZAP alerts', {
    contentType: 'application/json',
    body: json
  })
}

export { saveZapReport }
