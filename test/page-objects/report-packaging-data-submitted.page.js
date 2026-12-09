import { Page } from '#page-objects/page.js'
import { ReportPackagingDataSubmitPage } from '#page-objects/report-packaging-data-submit.page.js'

// "Packaging report submitted", shown once the producer has submitted their packaging data for a period (SUB-475).
class ReportPackagingDataSubmittedPage extends Page {
  // Submits, the only way to reach the page. In English: the button's Welsh is still awaited.
  async open({ period = '2026-H1' } = {}) {
    const submitPage = new ReportPackagingDataSubmitPage(this.page)

    await submitPage.open({ period })
    await submitPage.submitButton.click()
    await this.page.waitForURL(/\/report-packaging-data\/upload-success/)
  }

  get panelBody() {
    return this.page.locator('.govuk-panel__body')
  }

  // The page's own, not the cookie banner's or the footer's.
  get whatHappensNextHeading() {
    return this.page
      .getByTestId('app-page-body')
      .getByRole('heading', { level: 2 })
  }

  get viewStatusLink() {
    return this.page.getByTestId('view-status')
  }

  get returnLink() {
    return this.page.getByTestId('return-to-report-packaging-data')
  }

  get welshLink() {
    return this.page.getByRole('link', { name: 'Cymraeg' })
  }
}

export { ReportPackagingDataSubmittedPage }
