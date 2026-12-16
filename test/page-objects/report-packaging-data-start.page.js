import { Page } from '#page-objects/page.js'

// The journey's start page, with what to read before reporting packaging data for one data collection period
// (SUB-437). It can be shown in Welsh.
class ReportPackagingDataStartPage extends Page {
  // The language is in the address (SUB-450): ?lang=cy for Welsh, and the frontend's links keep it. English links
  // carry no lang (unless the browser's language is Welsh). Opening with lang=en anyway marks a page as one the test
  // opened, not one the frontend sent the browser to (see the session-ended upload test).
  open({ period = '2026-H1', lang = 'en' } = {}) {
    return super.open(
      `/report-packaging-data/start?${new URLSearchParams({ period, lang })}`
    )
  }

  get caption() {
    return this.page.getByTestId('app-heading-caption')
  }

  get guidanceLinks() {
    return this.page.getByTestId('guidance-links').getByRole('link')
  }

  get welshLink() {
    return this.page.getByRole('link', { name: 'Cymraeg' })
  }

  // A link styled as a button, so its role is button.
  startNowButton(name = 'Start now') {
    return this.page.getByRole('button', { name })
  }
}

export { ReportPackagingDataStartPage }
