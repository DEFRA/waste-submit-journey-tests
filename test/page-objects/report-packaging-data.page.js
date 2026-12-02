import { Page } from '#page-objects/page.js'

// "Report packaging data": the data collection periods a producer can report packaging data for (SUB-431).
class ReportPackagingDataPage extends Page {
  open() {
    return super.open('/report-packaging-data')
  }

  get periods() {
    return this.page.getByTestId('data-collection-periods')
  }

  // The link's accessible name includes the period, eg. "Report now for January to June 2026 (H1)".
  reportNowLink(period) {
    return this.periods.getByRole('link', { name: `Report now for ${period}` })
  }
}

export { ReportPackagingDataPage }
