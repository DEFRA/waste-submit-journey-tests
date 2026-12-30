import { test, expect } from '@playwright/test'

import { CookieBanner } from '#components/cookie-banner.js'
import { AboutPage } from '#page-objects/about.page.js'
import { CookiesPage } from '#page-objects/cookies.page.js'
import { Page } from '#page-objects/page.js'
import { ReportPackagingDataCheckYourUploadPage } from '#page-objects/report-packaging-data-check-your-upload.page.js'
import { ReportPackagingDataErrorPage } from '#page-objects/report-packaging-data-error.page.js'
import { ReportPackagingDataStartPage } from '#page-objects/report-packaging-data-start.page.js'
import { ReportPackagingDataSubmittedPage } from '#page-objects/report-packaging-data-submitted.page.js'
import { ReportPackagingDataUploadPage } from '#page-objects/report-packaging-data-upload.page.js'
import { ReportPackagingDataPage } from '#page-objects/report-packaging-data.page.js'
import {
  ORGANISATION_ID_ERRORS_FILE,
  WRONG_COLUMNS_FILE
} from '#support/packaging-data-file.js'
import { COOKIES } from '#support/security.js'
import { signInAgainIfAsked } from '#support/sign-in.js'
import {
  hasARealApi,
  NEEDS_A_REAL_API,
  submittingTest
} from '#support/submitting.js'

// The check your upload page's address names the submission it is about.
const CHECK_YOUR_UPLOAD_URL =
  /\/report-packaging-data\/check-and-submit\?submission=[0-9a-f-]{36}$/

// So does the page for a file with errors in its rows.
const FILE_ERRORS_URL =
  /\/report-packaging-data\/check-packaging-data-error\?submission=[0-9a-f-]{36}$/

const SUBMITTED_URL =
  /\/report-packaging-data\/upload-success\?submission=[0-9a-f-]{36}$/

const PERIOD = 'January to June (H1) 2026'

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
    await expect(new CookieBanner(page).banner).toBeHidden()
  })

  // The banner shows its message before the choice is saved, so each waits for the save, then checks the banner has
  // gone from the next page.
  for (const [choice, message] of [
    ['accept', 'acceptedMessage'],
    ['reject', 'rejectedMessage']
  ]) {
    test(`choosing to ${choice} analytics cookies from the banner saves the choice and hides the banner`, async ({
      page
    }) => {
      const aboutPage = new AboutPage(page)
      const cookieBanner = new CookieBanner(page)
      await aboutPage.open()

      const saved = await cookieBanner.chooseAndWaitForSave(choice)

      await expect(cookieBanner[message]).toBeVisible()
      expect(saved.status(), 'the frontend saves the choice').toBe(200)
      await new Page(page).open('/')
      await expect(cookieBanner.banner).toBeHidden()
    })
  }

  test('hiding the message after choosing from the banner', async ({
    page
  }) => {
    const aboutPage = new AboutPage(page)
    const cookieBanner = new CookieBanner(page)
    await aboutPage.open()
    await cookieBanner.accept()

    await cookieBanner.hide()

    await expect(cookieBanner.banner).toBeHidden()
  })

  // As when sign-in returns a user to a page in a folder, so it's the first page to set the cookie choice. The signed-in
  // state already has one from the home page, so the test removes it. Without Path=/ on the cookie, the browser keeps
  // that first, unconfirmed copy for the folder, sends it alongside the user's choice, and the banner comes back there.
  test('the banner stays hidden in a folder after choosing from the banner on its first page', async ({
    page,
    context
  }) => {
    const startPage = new ReportPackagingDataStartPage(page)
    const cookieBanner = new CookieBanner(page)
    await context.clearCookies({ name: COOKIES.consent.name })
    await startPage.open()

    const saved = await cookieBanner.chooseAndWaitForSave('accept')

    expect(saved.status(), 'the frontend saves the choice').toBe(200)
    await new ReportPackagingDataPage(page).open()
    await expect(cookieBanner.banner).toBeHidden()
    await startPage.open()
    await expect(cookieBanner.banner).toBeHidden()
  })

  test.describe('Google Tag Manager', () => {
    const GTM = 'https://www.googletagmanager.com'

    // Answer Google Tag Manager here, so no test sends analytics to a real container, in any environment.
    test.beforeEach(async ({ page }) => {
      await page.route(`${GTM}/**`, (route) =>
        route.fulfill({ contentType: 'text/javascript', body: '' })
      )
    })

    test('accepting analytics cookies from the banner loads Google Tag Manager without reloading the page', async ({
      page
    }) => {
      const aboutPage = new AboutPage(page)
      const cookieBanner = new CookieBanner(page)
      await aboutPage.open()
      const gtmKey = await cookieBanner.gtmKey()
      // eslint-disable-next-line playwright/no-skipped-test -- CDP dev has no container; test has a real one
      test.skip(!gtmKey, 'no Google Tag Manager container in this environment')
      const tagManager = page.locator(
        `script[src="${GTM}/gtm.js?id=${gtmKey}"]`
      )
      await expect(tagManager).toHaveCount(0)
      let reloaded = false
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) reloaded = true
      })

      const [loaded] = await Promise.all([
        page.waitForRequest((request) =>
          request.url().startsWith(`${GTM}/gtm.js`)
        ),
        cookieBanner.accept()
      ])

      expect(new URL(loaded.url()).searchParams.get('id')).toBe(gtmKey)
      await expect(tagManager).toHaveCount(1)
      expect(reloaded, 'the page is not reloaded').toBe(false)
    })

    test('rejecting analytics cookies from the banner deletes Google Analytics cookies and does not load Google Tag Manager', async ({
      page
    }) => {
      const aboutPage = new AboutPage(page)
      const cookieBanner = new CookieBanner(page)
      await aboutPage.open()
      // As Google Analytics would have set it, had the user accepted before.
      await page.context().addCookies([
        {
          name: '_ga',
          value: 'GA1.1.123456789.1700000000',
          domain: new URL(page.url()).hostname,
          path: '/'
        }
      ])
      const tagManagerRequests = []
      page.on('request', (request) => {
        if (request.url().startsWith(GTM)) tagManagerRequests.push(request)
      })

      await cookieBanner.chooseAndWaitForSave('reject')

      const cookies = await page.context().cookies()
      expect(cookies.map(({ name }) => name)).not.toContain('_ga')
      expect(tagManagerRequests).toHaveLength(0)
    })
  })

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false })

    for (const choice of ['accept', 'reject']) {
      test(`choosing to ${choice} analytics cookies from the banner returns to the page with the banner gone`, async ({
        page
      }) => {
        const aboutPage = new AboutPage(page)
        const cookieBanner = new CookieBanner(page)
        await aboutPage.open()

        await cookieBanner[choice]()

        await expect(page).toHaveURL(/\/about$/)
        await expect(cookieBanner.banner).toBeHidden()
      })
    }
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
      reportPackagingDataPage.reportNowLink('January to June (H1) 2026')
    ).toBeVisible()
  })

  test('choosing a period opens its start page', async ({ page }) => {
    const reportPackagingDataPage = new ReportPackagingDataPage(page)
    const startPage = new ReportPackagingDataStartPage(page)

    await reportPackagingDataPage.open()
    await reportPackagingDataPage
      .reportNowLink('January to June (H1) 2026')
      .click()

    await expect(page).toHaveURL(
      /\/report-packaging-data\/start\?period=2026-H1$/
    )
    await expect(startPage.caption).toHaveText('January to June (H1) 2026')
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

  // SUB-450: as in the regulators' and obligations services, the language is carried in the address, so each page the
  // journey goes to stays in Welsh, and English links carry no lang.
  test('Welsh stays on through the journey, and English switches back', async ({
    page
  }) => {
    const startPage = new ReportPackagingDataStartPage(page)
    const languages = page.getByRole('navigation', {
      name: /^(Language|Iaith)$/
    })

    await startPage.open()
    await languages.getByRole('link', { name: 'Cymraeg' }).click()

    await expect(languages.getByRole('link', { name: 'Cymraeg' })).toHaveCount(
      0
    )
    await startPage.startNowButton('Dechrau nawr').click()

    await expect(page).toHaveURL(
      /\/report-packaging-data\/packaging-report-upload\?period=2026-H1&lang=cy$/
    )
    await expect(page.locator('html')).toHaveAttribute('lang', 'cy')
    await expect(
      page.getByRole('link', { name: 'Yn ôl', exact: true })
    ).toHaveAttribute(
      'href',
      /\/report-packaging-data\/start\?period=2026-H1&lang=cy$/
    )

    await languages.getByRole('link', { name: 'English' }).click()

    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(
      page.getByRole('link', { name: 'Back', exact: true })
    ).toHaveAttribute('href', /\/report-packaging-data\/start\?period=2026-H1$/)
  })

  test('Start now goes to the upload page for the period', async ({ page }) => {
    const startPage = new ReportPackagingDataStartPage(page)
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await startPage.open()
    await startPage.startNowButton().click()

    await expect(page).toHaveURL(
      /\/report-packaging-data\/packaging-report-upload\?period=2026-H1$/
    )
    await expect(uploadPage.pageHeading).toHaveText('Upload packaging data')
    await expect(uploadPage.caption).toHaveText('January to June (H1) 2026')
    await expect(uploadPage.fileInput).toHaveAttribute('accept', '.csv')
    await expect(uploadPage.chooseFileButton).toBeVisible()
  })

  test('uploading a packaging data file waits while it is checked, then goes on to check your upload', async ({
    page
  }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()
    await uploadPage.upload()

    // The file goes to the CDP uploader, which sends the browser to the waiting page. That page reloads itself
    // until the file has been scanned and checked: a few seconds, longer in a deployed environment.
    await expect(uploadPage.pageHeading).toHaveText(
      'Checking packaging data file'
    )
    await expect(page).toHaveURL(CHECK_YOUR_UPLOAD_URL, { timeout: 60_000 })
    await expect(uploadPage.pageHeading).toHaveText('Check and submit')
  })

  // SUB-450: the CDP uploader sends the browser back to the address the frontend gave it, which keeps lang=cy, so the
  // waiting page and check your upload are in Welsh too. Their text isn't checked: it is a placeholder until the
  // translators' Welsh arrives.
  test('uploading in Welsh stays in Welsh through to check your upload', async ({
    page
  }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open({ lang: 'cy' })
    await uploadPage.upload()

    await expect(page).toHaveURL(
      /\/report-packaging-data\/check-and-submit\?submission=[0-9a-f-]{36}&lang=cy$/,
      { timeout: 60_000 }
    )
    await expect(page.locator('html')).toHaveAttribute('lang', 'cy')
  })

  // SUB-432: the session ends while the upload page is open. The uploader still takes the file and sends the browser
  // back, and the frontend sends it on to sign in. The browser must be let through to B2C: Chrome applies the Content
  // Security Policy's form-action to every redirect that follows a form, and used to leave the user on the upload page.
  //
  // Signed in again, the user is not left waiting. The new session can't say a file was sent, so the frontend asks the
  // API what it has. If the uploader has already reported the file, the user goes on to check your upload. If not, they
  // are sent straight back to choose their file again. Which one depends on how long the sign-in took, so either is right.
  test('uploading after the session has ended signs in again, then carries on or asks for the file again', async ({
    page,
    context,
    baseURL
  }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()
    // The frontend's cookies only: B2C's own stay, as they do when a session times out.
    await context.clearCookies({ domain: new URL(baseURL).hostname })
    await uploadPage.upload()

    // The upload page itself was opened with &lang=en, so its address alone doesn't count as being back.
    await signInAgainIfAsked(
      page,
      baseURL,
      /\/report-packaging-data\/(checking-packaging-data-file\?|check-and-submit\?|packaging-report-upload\?period=2026-H1$)/
    )

    await expect(page).toHaveURL(
      /\/report-packaging-data\/(check-and-submit\?submission=[0-9a-f-]{36}|packaging-report-upload\?period=2026-H1)$/,
      { timeout: 60_000 }
    )
    await expect(
      page
        .getByRole('heading', { name: 'Check and submit' })
        .or(
          uploadPage.errorSummaryLink.filter({ hasText: 'Select a CSV file' })
        )
    ).toBeVisible()
  })

  test('uploading without choosing a file shows an error on the upload page', async ({
    page
  }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()
    await uploadPage.uploadWithoutAFile()

    // The form still goes to the uploader, which sends the browser to the waiting page. That page asks the uploader
    // about the upload, learns no file came, and sends the user back to choose one.
    await expect(page).toHaveURL(
      /\/report-packaging-data\/packaging-report-upload\?/,
      { timeout: 60_000 }
    )
    await expect(uploadPage.pageHeading).toHaveText('Upload packaging data')
    await expect(page).toHaveTitle(/^Error: Upload packaging data/)
    await expect(uploadPage.errorSummary).toContainText('There is a problem')
    await expect(uploadPage.errorSummaryLink).toHaveText('Select a CSV file')
    await expect(uploadPage.errorSummaryLink).toHaveAttribute(
      'href',
      '#packaging-report-file'
    )
    await expect(uploadPage.fileInputError).toContainText('Select a CSV file')
  })

  // SUB-452: the file as a whole fails, so the user is back on the upload page, told why.
  test('uploading a file with the wrong columns shows an error on the upload page', async ({
    page
  }) => {
    test.setTimeout(120_000)
    const uploadPage = new ReportPackagingDataUploadPage(page)

    await uploadPage.open()
    await uploadPage.upload(WRONG_COLUMNS_FILE)

    await expect(page).toHaveURL(
      /\/report-packaging-data\/packaging-report-upload\?period=2026-H1$/,
      { timeout: 60_000 }
    )
    await expect(uploadPage.pageHeading).toHaveText('Upload packaging data')
    await expect(page).toHaveTitle(/^Error: Upload packaging data/)
    await expect(uploadPage.errorSummaryLink).toHaveText(
      /^\s*Column headings in the uploaded file might be missing, incorrect or in the wrong order\./
    )
    await expect(uploadPage.fileInputError).toContainText(
      'Column headings in the uploaded file might be missing, incorrect or in the wrong order.'
    )
  })

  // SUB-454: the errors are in the file's rows, so the user is told how many there are.
  test('uploading a file with organisation ID errors says how many there are', async ({
    page
  }) => {
    test.setTimeout(120_000)
    const uploadPage = new ReportPackagingDataUploadPage(page)
    const errorPage = new ReportPackagingDataErrorPage(page)

    await uploadPage.open()
    await uploadPage.upload(ORGANISATION_ID_ERRORS_FILE)

    await expect(page).toHaveURL(FILE_ERRORS_URL, { timeout: 60_000 })
    await expect(errorPage.pageHeading).toContainText('File cannot be uploaded')
    await expect(page).toHaveTitle(/^Error: File cannot be uploaded/)
    await expect(errorPage.errorCount).toHaveText(
      '2 errors that you must fix before you can upload your file'
    )
  })

  // As a user does it, by the page's own link. The real API keeps one submission for the period, so there the corrected
  // file has to take the place of the failed one.
  test('uploading a corrected file after one with errors goes on to check your upload', async ({
    page
  }) => {
    // Two uploads, each scanned and checked.
    test.setTimeout(180_000)
    const uploadPage = new ReportPackagingDataUploadPage(page)
    const errorPage = new ReportPackagingDataErrorPage(page)
    const reportPackagingDataPage = new ReportPackagingDataPage(page)
    const startPage = new ReportPackagingDataStartPage(page)

    await uploadPage.open()
    await uploadPage.upload(ORGANISATION_ID_ERRORS_FILE)
    await expect(page).toHaveURL(FILE_ERRORS_URL, { timeout: 60_000 })

    await errorPage.returnLink.click()
    await reportPackagingDataPage
      .reportNowLink('January to June (H1) 2026')
      .click()
    await startPage.startNowButton().click()
    await expect(uploadPage.pageHeading).toHaveText('Upload packaging data')
    await expect(uploadPage.errorSummary).toHaveCount(0)
    await uploadPage.upload()

    await expect(page).toHaveURL(CHECK_YOUR_UPLOAD_URL, { timeout: 60_000 })
    await expect(uploadPage.pageHeading).toHaveText('Check and submit')
  })

  test('the uploaded file downloads from check your upload', async ({
    page
  }) => {
    test.setTimeout(120_000)
    const checkPage = new ReportPackagingDataCheckYourUploadPage(page)

    await checkPage.open()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      checkPage.uploadedFileLink.click()
    ])

    expect(await download.failure()).toBeNull()
    expect(download.suggestedFilename()).toMatch(/\.csv$/)
  })

  test('submitting without confirming the data is accurate shows an error on check your upload', async ({
    page
  }) => {
    test.setTimeout(120_000)
    const checkPage = new ReportPackagingDataCheckYourUploadPage(page)

    await checkPage.open()
    await checkPage.submitButton.click()

    await expect(checkPage.errorSummaryLink).toHaveText(
      'Confirm that the data you are submitting is accurate'
    )
    await expect(checkPage.pageHeading).toHaveText('Check and submit')
  })

  test.describe('submitting packaging data', () => {
    submittingTest.setTimeout(120_000)

    submittingTest(
      'reporting packaging data for a period, from the list of periods to the submitted page',
      async ({ page }) => {
        const reportPackagingDataPage = new ReportPackagingDataPage(page)
        const startPage = new ReportPackagingDataStartPage(page)
        const uploadPage = new ReportPackagingDataUploadPage(page)
        const checkPage = new ReportPackagingDataCheckYourUploadPage(page)
        const submittedPage = new ReportPackagingDataSubmittedPage(page)

        await reportPackagingDataPage.open()
        await reportPackagingDataPage.reportNowLink(PERIOD).click()
        await startPage.startNowButton().click()
        await expect(uploadPage.pageHeading).toHaveText('Upload packaging data')
        await uploadPage.upload()
        await expect(page).toHaveURL(CHECK_YOUR_UPLOAD_URL, { timeout: 60_000 })
        await checkPage.submit()

        await expect(page).toHaveURL(SUBMITTED_URL)
        await expect(submittedPage.pageHeading).toHaveText(
          'Packaging report submitted'
        )
        await expect(submittedPage.panelBody).toHaveText(PERIOD)
        await expect(submittedPage.whatHappensNextHeading).toHaveText(
          'What happens next'
        )
      }
    )

    for (const [name, link] of [
      ['view the status of your packaging report', 'viewStatusLink'],
      ['Return to Report packaging data', 'returnLink']
    ]) {
      submittingTest(
        `the "${name}" link on the submitted page goes to Report packaging data`,
        async ({ page }) => {
          const submittedPage = new ReportPackagingDataSubmittedPage(page)

          await submittedPage.open()
          await submittedPage[link].click()

          await expect(page).toHaveURL(/\/report-packaging-data$/)
          await expect(submittedPage.pageHeading).toHaveText(
            'Report packaging data'
          )
        }
      )
    }

    // SUB-450: Welsh chosen before uploading stays on through submitting, to the submitted page and its links.
    submittingTest(
      'uploading and submitting in Welsh stays in Welsh through to the submitted page',
      async ({ page }) => {
        const uploadPage = new ReportPackagingDataUploadPage(page)
        const checkPage = new ReportPackagingDataCheckYourUploadPage(page)
        const submittedPage = new ReportPackagingDataSubmittedPage(page)

        await uploadPage.open({ lang: 'cy' })
        await uploadPage.upload()
        await expect(page).toHaveURL(
          /\/report-packaging-data\/check-and-submit\?submission=[0-9a-f-]{36}&lang=cy$/,
          { timeout: 60_000 }
        )
        await checkPage.submit()

        await expect(page).toHaveURL(
          /\/report-packaging-data\/upload-success\?submission=[0-9a-f-]{36}&lang=cy$/
        )
        await expect(page.locator('html')).toHaveAttribute('lang', 'cy')
        await expect(submittedPage.whatHappensNextHeading).toHaveText(
          'Beth sy’n digwydd nesaf'
        )
        await expect(submittedPage.viewStatusLink).toHaveAttribute(
          'href',
          /\/report-packaging-data\?lang=cy$/
        )
        await expect(submittedPage.returnLink).toHaveAttribute(
          'href',
          /\/report-packaging-data\?lang=cy$/
        )
      }
    )

    submittingTest(
      'the packaging report submitted page in Welsh',
      async ({ page }) => {
        const submittedPage = new ReportPackagingDataSubmittedPage(page)

        await submittedPage.open()
        await submittedPage.welshLink.click()

        await expect(page.locator('html')).toHaveAttribute('lang', 'cy')
        await expect(submittedPage.whatHappensNextHeading).toHaveText(
          'Beth sy’n digwydd nesaf'
        )
      }
    )

    // What the service remembers of a submission, so only with a real API.
    submittingTest.describe('once it is submitted', () => {
      // eslint-disable-next-line playwright/no-skipped-test -- the stub API can't play this
      submittingTest.skip(() => !hasARealApi(), NEEDS_A_REAL_API)

      submittingTest(
        'the period goes from not started to in progress to submitted, and links to its submitted page',
        async ({ page }) => {
          const reportPackagingDataPage = new ReportPackagingDataPage(page)
          const checkPage = new ReportPackagingDataCheckYourUploadPage(page)
          const submittedPage = new ReportPackagingDataSubmittedPage(page)
          const status = reportPackagingDataPage.status(PERIOD)

          await reportPackagingDataPage.open()
          await expect(status).toHaveText('Not started')

          await checkPage.open()
          const checkYourUpload = page.url()
          await reportPackagingDataPage.open()
          await expect(status).toHaveText('In progress')

          await page.goto(checkYourUpload)
          await checkPage.submit()
          await submittedPage.returnLink.click()
          await expect(status).toHaveText('Submitted')
          await expect(
            reportPackagingDataPage.reportNowLink(PERIOD)
          ).toHaveCount(0)

          await reportPackagingDataPage.viewSubmissionLink(PERIOD).click()
          await expect(page).toHaveURL(SUBMITTED_URL)
          await expect(submittedPage.panelBody).toHaveText(PERIOD)
        }
      )

      submittingTest(
        'it cannot be uploaded or submitted again: both pages go to the submitted page',
        async ({ page }) => {
          const uploadPage = new ReportPackagingDataUploadPage(page)
          const checkPage = new ReportPackagingDataCheckYourUploadPage(page)

          await checkPage.open()
          const checkYourUpload = page.url()
          await checkPage.submit()
          await expect(page).toHaveURL(SUBMITTED_URL)

          await uploadPage.open()
          await expect(page).toHaveURL(/\/upload-success\?submission=/)

          await page.goto(checkYourUpload)
          await expect(page).toHaveURL(SUBMITTED_URL)
        }
      )
    })
  })

  test('the upload page for a period that does not exist shows page not found', async ({
    page
  }) => {
    const uploadPage = new ReportPackagingDataUploadPage(page)

    const response = await uploadPage.open({ period: '2099-H1' })

    expect(response.status()).toBe(404)
    await expect(page.getByText('Page not found')).toBeVisible()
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
