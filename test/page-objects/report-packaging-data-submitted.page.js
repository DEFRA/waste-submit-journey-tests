import { Page } from '#page-objects/page.js'
import { ReportPackagingDataCheckYourUploadPage } from '#page-objects/report-packaging-data-check-your-upload.page.js'

// "Packaging report submitted", shown once the producer has submitted their packaging data for a period (SUB-475).
class ReportPackagingDataSubmittedPage extends Page {
  // Uploads a file and submits it, the way a user first reaches the page. Only in a submittingTest, which deletes the
  // submission afterwards (test/support/submitting.js).
  async open({ period = '2026-H1' } = {}) {
    const checkPage = new ReportPackagingDataCheckYourUploadPage(this.page)

    await checkPage.open({ period })
    await checkPage.submit()
    await this.page.waitForURL(/\/report-packaging-data\/upload-success\?/)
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
