import { Page } from '#page-objects/page.js'

// "File cannot be uploaded": the file's rows have errors, so it can't be submitted (SUB-454). It says how many there
// are, and sends the user back to choose a period and upload a corrected file.
class ReportPackagingDataErrorPage extends Page {
  get errorCount() {
    return this.page.getByTestId('error-count')
  }

  get returnLink() {
    return this.page.getByTestId('return-to-report-packaging-data')
  }
}

export { ReportPackagingDataErrorPage }
