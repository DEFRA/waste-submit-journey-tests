import { Page } from '#page-objects/page.js'
import { ReportPackagingDataStartPage } from '#page-objects/report-packaging-data-start.page.js'

// "Check your upload", where the producer submits their packaging data to the regulator. A placeholder for now
// (SUB-475): it has only the Submit packaging data button, until SUB-440 and SUB-461 build the page. It needs a data
// period chosen in the session, which the start page sets.
class ReportPackagingDataCheckYourUploadPage extends Page {
  // Asks for a language, as the start page's object does: a language chosen with ?lang is remembered for the session.
  async open({ period = '2026-H1', lang = 'en' } = {}) {
    await new ReportPackagingDataStartPage(this.page).open({ period, lang })

    return super.open(
      `/report-packaging-data/check-your-answers?${new URLSearchParams({ lang })}`
    )
  }

  get caption() {
    return this.page.getByTestId('app-heading-caption')
  }

  get submitButton() {
    return this.page.getByRole('button', { name: 'Submit packaging data' })
  }
}

export { ReportPackagingDataCheckYourUploadPage }
