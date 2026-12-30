import { test, expect } from '@playwright/test'

import { CookieBanner } from '#components/cookie-banner.js'
import { AboutPage } from '#page-objects/about.page.js'
import { CookiesPage } from '#page-objects/cookies.page.js'
import { HomePage } from '#page-objects/home.page.js'
import { Page } from '#page-objects/page.js'
import { ReportPackagingDataStartPage } from '#page-objects/report-packaging-data-start.page.js'
import { ReportPackagingDataCheckYourUploadPage } from '#page-objects/report-packaging-data-check-your-upload.page.js'
import { ReportPackagingDataErrorPage } from '#page-objects/report-packaging-data-error.page.js'
import { ReportPackagingDataSubmittedPage } from '#page-objects/report-packaging-data-submitted.page.js'
import { ReportPackagingDataUploadPage } from '#page-objects/report-packaging-data-upload.page.js'
import { ReportPackagingDataPage } from '#page-objects/report-packaging-data.page.js'
import { expectNoAccessibilityViolations } from '#support/accessibility.js'
import { ORGANISATION_ID_ERRORS_FILE } from '#support/packaging-data-file.js'
import {
  hasARealApi,
  NEEDS_A_REAL_API,
  submittingTest
} from '#support/submitting.js'

// ACCEPTED FAILURE (SUB-461): GOV.UK Frontend's file upload puts a visually hidden comma among the visible words of its
// button. axe takes the button's name not to match its visible text (rule label-content-name-mismatch, WCAG 2.5.3 Label
// in Name), although every visible word is in the name. So that one rule isn't run on the upload page, and this checks
// the button's name instead. Every other rule is run.
async function expectNoAccessibilityViolationsOnUploadPage(page, uploadPage) {
  await expect(uploadPage.chooseFileButton).toHaveAccessibleName(
    /Choose packaging data file.*No file chosen.*Choose CSV file or drop CSV file/
  )
  await expectNoAccessibilityViolations(page, {
    acceptedRules: ['label-content-name-mismatch']
  })
}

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
    await expectNoAccessibilityViolationsOnUploadPage(page, uploadPage)
  })

  // The error state: the error summary, and the error message by the file input. The form is sent with no file,
  // the one error a test can cause on demand.
  test('upload packaging data page, with an error', async ({ page }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()
    await uploadPage.uploadWithoutAFile()

    await expect(uploadPage.errorSummary).toBeVisible({ timeout: 60_000 })
    await expect(uploadPage.fileInputError).toBeVisible()
    await expectNoAccessibilityViolationsOnUploadPage(page, uploadPage)
  })

  // One upload for both pages after it, as a user goes: "checking" while the file is scanned, then "check your
  // upload". They're one test because the API allows one upload at a time: a second upload straight after the first
  // would be sent to the first one's checking page instead of the upload page.
  test('checking packaging data file and check your upload pages', async ({
    page
  }) => {
    // The upload, the scan and the wait for the file's result.
    test.setTimeout(120_000)
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()
    await uploadPage.upload()

    // ACCEPTED FAILURE (SUB-432): the page reloads itself with a meta refresh, so it works without JavaScript. axe
    // reports that as a critical violation (rule meta-refresh, WCAG 2.2.1 Timing Adjustable), so that one rule isn't
    // run here. Every other rule is. The page reloads after 3 seconds, and the scan is done well before that.
    await test.step('checking packaging data file page, apart from its meta refresh', async () => {
      await expect(uploadPage.pageHeading).toHaveText(
        'Checking packaging data file'
      )
      await expectNoAccessibilityViolations(page, {
        acceptedRules: ['meta-refresh']
      })
    })

    await test.step('check your upload page', async () => {
      await expect(uploadPage.pageHeading).toHaveText('Check and submit', {
        timeout: 60_000
      })
      await expectNoAccessibilityViolations(page)
    })
  })

  test('check your upload page, with an error', async ({ page }) => {
    test.setTimeout(120_000)
    const checkPage = new ReportPackagingDataCheckYourUploadPage(page)

    await checkPage.open()
    await checkPage.submitButton.click()

    await expect(checkPage.errorSummaryLink).toBeVisible()
    await expectNoAccessibilityViolations(page)
  })

  // SUB-454: the file's rows have errors.
  test('file cannot be uploaded page', async ({ page }) => {
    test.setTimeout(120_000)
    const uploadPage = new ReportPackagingDataUploadPage(page)
    const errorPage = new ReportPackagingDataErrorPage(page)

    await uploadPage.open()
    await uploadPage.upload(ORGANISATION_ID_ERRORS_FILE)

    await expect(errorPage.pageHeading).toContainText(
      'File cannot be uploaded',
      { timeout: 60_000 }
    )
    await expect(errorPage.errorCount).toBeVisible()
    await expectNoAccessibilityViolations(page)
  })

  submittingTest(
    'packaging report submitted page, in English and Welsh',
    async ({ page }) => {
      submittingTest.setTimeout(120_000)
      const submittedPage = new ReportPackagingDataSubmittedPage(page)

      await submittedPage.open()
      await expect(submittedPage.pageHeading).toHaveText(
        'Packaging report submitted'
      )
      await expectNoAccessibilityViolations(page)

      await submittedPage.welshLink.click()
      await expect(page.locator('html')).toHaveAttribute('lang', 'cy')
      await expectNoAccessibilityViolations(page)
    }
  )

  // Its status tag is another colour, and its link another one, from a period still to report for.
  submittingTest(
    'report packaging data page, with a period submitted',
    async ({ page }) => {
      // eslint-disable-next-line playwright/no-skipped-test -- the stub API can't play this
      submittingTest.skip(!hasARealApi(), NEEDS_A_REAL_API)
      submittingTest.setTimeout(120_000)
      const submittedPage = new ReportPackagingDataSubmittedPage(page)
      const reportPackagingDataPage = new ReportPackagingDataPage(page)

      await submittedPage.open()
      await submittedPage.returnLink.click()

      await expect(
        reportPackagingDataPage.viewSubmissionLink('January to June (H1) 2026')
      ).toBeVisible()
      await expectNoAccessibilityViolations(page)
    }
  )

  test('page not found', async ({ page }) => {
    const notFoundPage = new Page(page)

    await notFoundPage.open('/this-page-does-not-exist')

    await expect(notFoundPage.pageHeading).toContainText('404')
    await expect(page.getByText('Page not found')).toBeVisible()
    await expectNoAccessibilityViolations(page)
  })
})
