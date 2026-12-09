import { Page } from '#page-objects/page.js'
import { ReportPackagingDataCheckYourUploadPage } from '#page-objects/report-packaging-data-check-your-upload.page.js'

// "Packaging report submitted", shown once the producer has submitted their packaging data for a period (SUB-475).
class ReportPackagingDataSubmittedPage extends Page {
  // Submits from check your upload, the only way to reach the page. In English: the button's Welsh is still awaited.
  async open({ period = '2026-H1' } = {}) {
    const checkYourUploadPage = new ReportPackagingDataCheckYourUploadPage(
      this.page
    )

    await checkYourUploadPage.open({ period })
    await checkYourUploadPage.submitButton.click()
    await this.page.waitForURL(/\/report-packaging-data\/upload-success/)
  }

  get panelBody() {
    return this.page.locator('.govuk-panel__body')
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
