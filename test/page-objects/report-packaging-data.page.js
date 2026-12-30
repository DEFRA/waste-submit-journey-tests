import { Page } from '#page-objects/page.js'

// "Report packaging data": the data collection periods a producer can report packaging data for (SUB-431).
class ReportPackagingDataPage extends Page {
  open() {
    return super.open('/report-packaging-data')
  }

  get periods() {
    return this.page.getByTestId('data-collection-periods')
  }

  // The link's accessible name includes the period, eg. "Report now for January to June (H1) 2026".
  reportNowLink(period) {
    return this.periods.getByRole('link', { name: `Report now for ${period}` })
  }

  // In its place once the period's data has been submitted.
  viewSubmissionLink(period) {
    return this.periods.getByRole('link', {
      name: `View submission for ${period}`
    })
  }

  // The period's status: "Not started", "In progress" or "Submitted".
  status(period) {
    return this.periods
      .getByRole('row')
      .filter({ hasText: period })
      .locator('.govuk-tag')
  }
}

export { ReportPackagingDataPage }
