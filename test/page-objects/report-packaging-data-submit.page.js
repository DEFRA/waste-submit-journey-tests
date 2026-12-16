import { Page } from '#page-objects/page.js'
import { ReportPackagingDataStartPage } from '#page-objects/report-packaging-data-start.page.js'

// "Submit packaging data": a placeholder (SUB-475) with only the Submit packaging data button, which goes on to the
// packaging report submitted page. SUB-461 moves the button to check your upload and removes this page. It needs a
// data period chosen in the session, which the start page sets.
class ReportPackagingDataSubmitPage extends Page {
  // Asks for a language, as the start page's object does: a language chosen with ?lang is remembered for the session.
  async open({ period = '2026-H1', lang = 'en' } = {}) {
    await new ReportPackagingDataStartPage(this.page).open({ period, lang })

    return super.open(
      `/report-packaging-data/submit-packaging-data?${new URLSearchParams({ lang })}`
    )
  }

  get caption() {
    return this.page.getByTestId('app-heading-caption')
  }

  get submitButton() {
    return this.page.getByRole('button', { name: 'Submit packaging data' })
  }
}

export { ReportPackagingDataSubmitPage }
