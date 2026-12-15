import { expect } from '@playwright/test'

import { Page } from '#page-objects/page.js'
import { ReportPackagingDataUploadPage } from '#page-objects/report-packaging-data-upload.page.js'

// "Check your upload": the file the producer uploaded, for them to check, confirm and submit to the regulator (SUB-461).
class ReportPackagingDataCheckYourUploadPage extends Page {
  // Uploads a file, the way a user reaches the page, and waits for it to be checked. The wait is longer in a deployed
  // environment, so a test that opens this page needs a longer timeout than the default.
  async open({ period = '2026-H1' } = {}) {
    const uploadPage = new ReportPackagingDataUploadPage(this.page)

    await uploadPage.open({ period })
    await uploadPage.upload()
    await expect(this.pageHeading).toHaveText('Check your upload', {
      timeout: 60_000
    })
  }

  get uploadedFileLink() {
    return this.page.locator('.govuk-summary-list').getByRole('link')
  }

  get confirmation() {
    return this.page.getByRole('checkbox', {
      name: /^I confirm that the data I am submitting/
    })
  }

  get submitButton() {
    return this.page.getByRole('button', { name: 'Submit packaging data' })
  }

  get errorSummaryLink() {
    return this.page.locator('.govuk-error-summary').getByRole('link')
  }

  async submit() {
    await this.confirmation.check()
    await this.submitButton.click()
  }
}

export { ReportPackagingDataCheckYourUploadPage }
