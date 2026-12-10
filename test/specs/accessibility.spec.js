import { test, expect } from '@playwright/test'

import { CookieBanner } from '#components/cookie-banner.js'
import { AboutPage } from '#page-objects/about.page.js'
import { CookiesPage } from '#page-objects/cookies.page.js'
import { HomePage } from '#page-objects/home.page.js'
import { Page } from '#page-objects/page.js'
import { ReportPackagingDataStartPage } from '#page-objects/report-packaging-data-start.page.js'
import { ReportPackagingDataUploadPage } from '#page-objects/report-packaging-data-upload.page.js'
import { ReportPackagingDataPage } from '#page-objects/report-packaging-data.page.js'
import { expectNoAccessibilityViolations } from '#support/accessibility.js'

// One test per page and state a user can reach: each checks it's on the right page, then scans it with axe against
// WCAG 2.2 AA (the EPR Test Strategy's standard). Automated checks find only some issues; the manual checks in the
// EPR Accessibility testing guidance (keyboard, zoom, display settings, read aloud) still apply.
test.describe('accessibility (WCAG 2.2 AA)', { tag: '@accessibility' }, () => {
  test('home page, with the cookie banner', async ({ page }) => {
    const homePage = new HomePage(page)
    const cookieBanner = new CookieBanner(page)

    await homePage.open()

    await expect(homePage.pageHeading).toHaveText('Home')
    await expect(cookieBanner.acceptButton).toBeVisible()
    await expectNoAccessibilityViolations(page)
  })

  test('cookie banner after accepting analytics cookies', async ({ page }) => {
    const homePage = new HomePage(page)
    const cookieBanner = new CookieBanner(page)

    await homePage.open()
    await cookieBanner.accept()

    await expect(cookieBanner.acceptedMessage).toBeVisible()
    await expectNoAccessibilityViolations(page)
  })

  test('about page', async ({ page }) => {
    const aboutPage = new AboutPage(page)

    await aboutPage.open()

    await expect(aboutPage.pageHeading).toContainText('About')
    await expectNoAccessibilityViolations(page)
  })

  test('cookies page', async ({ page }) => {
    const cookiesPage = new CookiesPage(page)

    await cookiesPage.open()

    await expect(cookiesPage.pageHeading).toHaveText('Cookies')
    await expectNoAccessibilityViolations(page)
  })

  test('cookies page after saving cookie settings', async ({ page }) => {
    const cookiesPage = new CookiesPage(page)

    await cookiesPage.open()
    await cookiesPage.saveAnalytics('No')

    await expect(cookiesPage.successBanner).toBeVisible()
    await expectNoAccessibilityViolations(page)
  })

  test('report packaging data page', async ({ page }) => {
    const reportPackagingDataPage = new ReportPackagingDataPage(page)

    await reportPackagingDataPage.open()

    await expect(reportPackagingDataPage.pageHeading).toHaveText(
      'Report packaging data'
    )
    await expectNoAccessibilityViolations(page)
  })

  test('report packaging data start page', async ({ page }) => {
    const startPage = new ReportPackagingDataStartPage(page)

    await startPage.open()

    await expect(startPage.pageHeading).toHaveText('Report packaging data')
    await expectNoAccessibilityViolations(page)
  })

  test('report packaging data start page in Welsh', async ({ page }) => {
    const startPage = new ReportPackagingDataStartPage(page)

    await startPage.open({ lang: 'cy' })

    await expect(startPage.pageHeading).toHaveText(
      'Rhoi gwybod am ddata pecynwaith'
    )
    await expectNoAccessibilityViolations(page)
  })

  test('upload packaging data page', async ({ page }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()

    await expect(uploadPage.pageHeading).toHaveText('Upload packaging data')
    await expectNoAccessibilityViolations(page)
  })

  // The error state: the error summary, and the error message by the file input. The form is sent with no file,
  // the one error a test can cause on demand.
  test('upload packaging data page, with an error', async ({ page }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()
    await uploadPage.uploadWithoutAFile()

    await expect(uploadPage.errorSummary).toBeVisible({ timeout: 60_000 })
    await expect(uploadPage.fileInputError).toBeVisible()
    await expectNoAccessibilityViolations(page)
  })

  // ACCEPTED FAILURE (SUB-432): the page reloads itself with a meta refresh, so it works without JavaScript. axe
  // reports that as a critical violation (rule meta-refresh, WCAG 2.2.1 Timing Adjustable), so that one rule isn't
  // run here. Every other rule is. The page reloads after 3 seconds, and the scan is done well before that.
  test('checking packaging data file page, apart from its meta refresh', async ({
    page
  }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()
    await uploadPage.upload()

    await expect(uploadPage.pageHeading).toHaveText(
      'Checking packaging data file'
    )
    await expectNoAccessibilityViolations(page, {
      acceptedRules: ['meta-refresh']
    })
  })

  // SKIPPED (SUB-432): "check your upload" is still being built; the page is a placeholder. Turn this back on when
  // it's done. Merge it with the "checking" test above then, so one upload covers both: the API allows one upload at a
  // time, so a second upload straight after the first is sent to the first one's checking page.
  // eslint-disable-next-line playwright/no-skipped-test -- the page is still being built (SUB-432)
  test.skip('check your upload page', async ({ page }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()
    await uploadPage.upload()

    await expect(uploadPage.pageHeading).toHaveText('Check your upload', {
      timeout: 60_000
    })
    await expectNoAccessibilityViolations(page)
  })

  test('page not found', async ({ page }) => {
    const notFoundPage = new Page(page)

    await notFoundPage.open('/this-page-does-not-exist')

    await expect(notFoundPage.pageHeading).toContainText('404')
    await expect(page.getByText('Page not found')).toBeVisible()
    await expectNoAccessibilityViolations(page)
  })
})
