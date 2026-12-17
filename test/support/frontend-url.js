// Where the frontend runs. In this repo's compose.yml it is behind https-proxy (see the comments there); on CDP each
// environment has its own address.
export const COMPOSE_FRONTEND_URL = 'https://localhost:3000'

export const cdpFrontendUrl = (environment) =>
  `https://waste-submit-reg-packaging-fe.${environment}.cdp-int.defra.cloud`
