import { Page } from '#page-objects/page.js'

// A packaging data file: the header row and one row. The header is the 15 columns of EPR's packaging data file, in
// its order: the backend refuses a file whose header is anything else. The row's values aren't checked yet.
const PACKAGING_DATA_FILE = {
  name: 'journey-test-packaging-data.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(
    'organisation_id,subsidiary_id,organisation_size,submission_period,packaging_activity,packaging_type,' +
      'packaging_class,packaging_material,packaging_material_subtype,from_country,to_country,' +
      'packaging_material_weight,packaging_material_units,transitional_packaging_units,ram_rag_rating\r\n' +
      '100001,,L,2026-H1,SO,HH,P1,PL,,,,1000,,,\r\n'
  )
}

// Where a producer chooses their packaging data file for one data collection period and uploads it (SUB-432). The
// form posts the file to the CDP uploader, which sends the browser on to the "checking" page while it scans the
// file; that page reloads itself until the file has been checked, then goes on to "check your upload".
class ReportPackagingDataUploadPage extends Page {
  // Opens with lang=en, as the start page's object does, so its address differs from the one the frontend sends the
  // browser to.
  open({ period = '2026-H1', lang = 'en' } = {}) {
    return super.open(
      `/report-packaging-data/packaging-report-upload?${new URLSearchParams({ period, lang })}`
    )
  }

  get caption() {
    return this.page.getByTestId('app-heading-caption')
  }

  // Not by its label: with JavaScript, GOV.UK Frontend's file upload hides the input and gives its label to the button
  // and drop area it shows instead.
  get fileInput() {
    return this.page.locator('input[type="file"]')
  }

  get chooseFileButton() {
    return this.page.getByRole('button', { name: 'Choose CSV file' })
  }

  get uploadButton() {
    return this.page.getByRole('button', { name: 'Upload' })
  }

  async upload(file = PACKAGING_DATA_FILE) {
    await this.fileInput.setInputFiles(file)
    await this.uploadButton.click()
  }

  // Sends the form with no file chosen. It still goes to the uploader, which tells the frontend, when asked, that
  // no file came: the user is sent back here with an error.
  async uploadWithoutAFile() {
    await this.uploadButton.click()
  }

  // The GOV.UK error summary at the top of the page, and the error by the file input, after an upload is refused.
  get errorSummary() {
    return this.page.locator('.govuk-error-summary')
  }

  get errorSummaryLink() {
    return this.errorSummary.getByRole('link')
  }

  get fileInputError() {
    return this.page.locator('#packaging-report-file-error')
  }
}

export { ReportPackagingDataUploadPage }
