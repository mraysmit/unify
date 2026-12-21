import { OidcClient, WebStorageStateStore } from 'oidc-client-ts'
import type { Settings } from './client'

// Only the short-lived PKCE transaction survives the redirect. No UserManager or persisted user.
export function identity(config: Settings) {
  const client = new OidcClient({
    authority: config.issuer,
    client_id: config.clientId,
    redirect_uri: location.origin + '/ui/',
    response_type: 'code',
    scope: 'openid profile',
    disablePKCE: false,
    stateStore: new WebStorageStateStore({ store: sessionStorage, prefix: 'unify.' }),
  })
  return {
    async requestUrl() {
      await client.clearStaleState()
      const request = await client.createSigninRequest({})
      return request.url
    },
    async finish(url: string) {
      const response = await client.processSigninResponse(url)
      if (!response.access_token || !response.expires_in || response.expires_in <= 0) {
        throw Error('Session expired')
      }
      return { bearer: response.access_token, lifetime: response.expires_in * 1000 }
    },
  }
}
