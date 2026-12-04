import { test, expect } from '@playwright/test'

import { CookieBanner } from '#components/cookie-banner.js'
import { AboutPage } from '#page-objects/about.page.js'
import { CookiesPage } from '#page-objects/cookies.page.js'
import { Page } from '#page-objects/page.js'
import { ReportPackagingDataStartPage } from '#page-objects/report-packaging-data-start.page.js'
import { ReportPackagingDataPage } from '#page-objects/report-packaging-data.page.js'

// Every page and form a user can reach on the frontend, beyond the home page (home.spec.js). Besides checking each
// works, they're what the security scan sees: ZAP only scans the pages the tests visit, and npm run test:security
// leaves out the @accessibility tests. A new page needs a test here too.
test.describe('the pages a user can reach', () => {
  test('the about page loads', async ({ page }) => {
    const aboutPage = new AboutPage(page)

    await aboutPage.open()

    await expect(aboutPage.pageHeading).toContainText('About')
  })

  test('the cookies page loads', async ({ page }) => {
    const cookiesPage = new CookiesPage(page)

    await cookiesPage.open()

    await expect(cookiesPage.pageHeading).toHaveText('Cookies')
  })

  test('saving cookie settings on the cookies page', async ({ page }) => {
    const cookiesPage = new CookiesPage(page)

    await cookiesPage.open()
    await cookiesPage.saveAnalytics('Yes')

    await expect(cookiesPage.successBanner).toBeVisible()
    await expect(cookiesPage.analyticsOption('Yes')).toBeChecked()
  })

  test('accepting analytics cookies from the banner', async ({ page }) => {
    const aboutPage = new AboutPage(page)
    const cookieBanner = new CookieBanner(page)

    await aboutPage.open()
    await cookieBanner.accept()

    await expect(cookieBanner.acceptedMessage).toBeVisible()
  })

  test('rejecting analytics cookies from the banner', async ({ page }) => {
    const aboutPage = new AboutPage(page)
    const cookieBanner = new CookieBanner(page)

    await aboutPage.open()
    await cookieBanner.reject()

    await expect(cookieBanner.rejectedMessage).toBeVisible()
  })

  test('the report packaging data page lists the periods to report for', async ({
    page
  }) => {
    const reportPackagingDataPage = new ReportPackagingDataPage(page)

    await reportPackagingDataPage.open()

    await expect(reportPackagingDataPage.pageHeading).toHaveText(
      'Report packaging data'
    )
    await expect(
      reportPackagingDataPage.reportNowLink('January to June 2026 (H1)')
    ).toBeVisible()
  })

  test('choosing a period opens its start page', async ({ page }) => {
    const reportPackagingDataPage = new ReportPackagingDataPage(page)
    const startPage = new ReportPackagingDataStartPage(page)

    await reportPackagingDataPage.open()
    await reportPackagingDataPage
      .reportNowLink('January to June 2026 (H1)')
      .click()

    await expect(page).toHaveURL(
      /\/report-packaging-data\/start\?period=2026-H1$/
    )
    // The start page keeps the language chosen earlier in the session, so this holds in English and Welsh.
    await expect(startPage.caption).toContainText('January to June 2026 (H1)')
  })

  test('the start page links to the guidance in new tabs', async ({ page }) => {
    const startPage = new ReportPackagingDataStartPage(page)

    await startPage.open()

    await expect(startPage.pageHeading).toHaveText('Report packaging data')
    await expect(startPage.guidanceLinks).toHaveCount(3)
    for (const link of await startPage.guidanceLinks.all()) {
      await expect(link).toHaveAttribute('target', '_blank')
    }
  })

  test('the start page in Welsh', async ({ page }) => {
    const startPage = new ReportPackagingDataStartPage(page)

    await startPage.open()
    await startPage.welshLink.click()

    await expect(page.locator('html')).toHaveAttribute('lang', 'cy')
    await expect(startPage.pageHeading).toHaveText(
      'Rhoi gwybod am ddata pecynwaith'
    )
  })

  test('Start now goes to the next page of the journey', async ({ page }) => {
    const startPage = new ReportPackagingDataStartPage(page)

    await startPage.open()
    await startPage.startNowButton().click()

    await expect(page).toHaveURL(/\/report-packaging-data\/confirm-period$/)
    await expect(startPage.pageHeading).toHaveText(
      'Do you want to report packaging data for January to June 2026 (H1)?'
    )
  })

  test('the start page for a period that does not exist shows page not found', async ({
    page
  }) => {
    const startPage = new ReportPackagingDataStartPage(page)

    const response = await startPage.open({ period: '2099-H1' })

    expect(response.status()).toBe(404)
    await expect(page.getByText('Page not found')).toBeVisible()
  })

  test('a page that does not exist shows page not found', async ({ page }) => {
    const notFoundPage = new Page(page)

    const response = await notFoundPage.open('/this-page-does-not-exist')

    expect(response.status()).toBe(404)
    await expect(notFoundPage.pageHeading).toContainText('404')
    await expect(page.getByText('Page not found')).toBeVisible()
  })

  // The banner shows its confirmation as soon as the button is clicked, before the choice is saved, so these wait for
  // the save and then check the banner has gone from the next page, which only happens if the frontend saved it.
  for (const choice of ['accept', 'reject']) {
    test(`choosing to ${choice} analytics cookies from the banner on page not found saves the choice`, async ({
      page
    }) => {
      const notFoundPage = new Page(page)
      const cookieBanner = new CookieBanner(page)
      await notFoundPage.open('/this-page-does-not-exist')

      const [saved] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            new URL(response.url()).pathname.endsWith('/cookies')
        ),
        cookieBanner[choice]()
      ])

      expect(saved.status(), 'the frontend saves the choice').toBe(200)
      await notFoundPage.open('/this-page-does-not-exist')
      await expect(cookieBanner.banner).toBeHidden()
    })
  }
})
