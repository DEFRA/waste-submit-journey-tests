import { Page } from '#page-objects/page.js'

// A packaging data file: the header row and one row. What is in it doesn't matter to these tests: the file is
// uploaded, not validated.
const PACKAGING_DATA_FILE = {
  name: 'journey-test-packaging-data.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(
    'organisation_id,subsidiary_id,organisation_size,submission_period,packaging_activity,packaging_type,' +
      'packaging_class,packaging_material,packaging_material_subtype,from_country,to_country,' +
      'packaging_material_weight,packaging_material_units\r\n' +
      '100001,,L,2026-H1,SO,HH,P1,PL,,,,1000,\r\n'
  )
}

// Where a producer chooses their packaging data file for one data collection period and uploads it (SUB-432). The
// form posts the file to the CDP uploader, which sends the browser on to the "checking" page while it scans the
// file; that page reloads itself until the file has been checked, then goes on to "check your upload".
class ReportPackagingDataUploadPage extends Page {
  // Asks for English, as the start page's object does: a language chosen with ?lang is remembered for the session.
  open({ period = '2026-H1', lang = 'en' } = {}) {
    return super.open(
      `/report-packaging-data/packaging-report-upload?${new URLSearchParams({ period, lang })}`
    )
  }

  get caption() {
    return this.page.getByTestId('app-heading-caption')
  }

  get fileInput() {
    return this.page.getByLabel('Choose packaging data file')
  }

  get uploadButton() {
    return this.page.getByRole('button', { name: 'Upload' })
  }

  async upload(file = PACKAGING_DATA_FILE) {
    await this.fileInput.setInputFiles(file)
    await this.uploadButton.click()
  }

  // The "checking" page reloads itself every few seconds and then moves on, which would pull the page out from
  // under a check that takes a moment, such as the accessibility scan. This keeps it still.
  holdTheCheckingPage() {
    return this.page.route(
      // Its address ends with the upload's reference, ?upload=.
      '**/report-packaging-data/checking-packaging-data-file?*',
      async (route) => {
        const response = await route.fetch()
        const body = (await response.text()).replace(
          /<meta http-equiv="refresh"[^>]*>/,
          ''
        )
        await route.fulfill({ response, body })
      }
    )
  }
}

export { ReportPackagingDataUploadPage }
