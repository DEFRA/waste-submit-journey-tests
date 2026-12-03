// The cookie banner the layout shows on every page until the user accepts or rejects analytics cookies.
class CookieBanner {
  constructor(page) {
    this.page = page
  }

  get banner() {
    return this.page.getByRole('region', { name: /^Cookies on / })
  }

  get acceptButton() {
    return this.banner.getByRole('button', {
      name: 'Accept analytics cookies'
    })
  }

  get rejectButton() {
    return this.banner.getByRole('button', {
      name: 'Reject analytics cookies'
    })
  }

  get acceptedMessage() {
    return this.banner.getByText("You've accepted analytics cookies.")
  }

  get rejectedMessage() {
    return this.banner.getByText("You've rejected analytics cookies.")
  }

  // On the accepted or rejected message, once a choice is made.
  get hideButton() {
    return this.banner.getByRole('button', { name: 'Hide this message' })
  }

  // The Google Tag Manager container the banner's script loads when the user accepts, or null where the environment
  // has none.
  gtmKey() {
    return this.banner.getAttribute('data-gtm-key')
  }

  accept() {
    return this.acceptButton.click()
  }

  reject() {
    return this.rejectButton.click()
  }

  hide() {
    return this.hideButton.click()
  }

  // With JavaScript, the banner shows its message as soon as the button is clicked and saves the choice in the
  // background. This clicks, then waits for the save, and returns its response.
  async chooseAndWaitForSave(choice) {
    const [saved] = await Promise.all([
      this.page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname.endsWith('/cookies')
      ),
      this[choice]()
    ])
    return saved
  }
}

export { CookieBanner }
