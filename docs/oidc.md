# Sign in with an OpenID Connect provider

On an HTTPS Paperless-ngx server, Waraq reads the Paperless Headless
configuration and shows **Sign in with {provider}** for each provider that
offers token sign-in. It opens your default Android browser, where an existing
identity-provider session can save you from entering your credentials again.
Password and API-token sign-in are also available.

## Set up the provider

Start with Paperless-ngx 3.0 or newer, a working Paperless web sign-in, and an
OpenID Connect provider with HTTPS discovery and `openid profile email`
scopes. Paperless verifies the ID token with the provider's published signing
keys (`jwks_uri`). Use an asymmetrically signed, unencrypted ID token. Use the
same OIDC client and the same linked Paperless account for the website and Waraq.

1. Keep the existing web callback and client ID. Add
   `dev.mhakmi.waraq://oidc-callback` to the client's allowed redirect URIs.
   Match both URIs exactly.
2. Configure the client as public and enforce S256 PKCE for authorization code
   requests. Waraq exchanges the code without a client secret. Before making
   the change, check that Paperless already uses S256 PKCE and that your
   provider accepts the Paperless web token request after the switch. Paperless
   may still send the previously configured secret. Test the web login before
   rolling out the app login.
3. Require explicit user interaction on every authorization request, even with
   an existing browser session and prior consent. The private-use callback
   scheme cannot prove which app is requesting authorization.
   See [RFC 8252, section 8.6](https://www.rfc-editor.org/rfc/rfc8252.html#section-8.6).
4. Keep the provider configuration and account links in Paperless. Open the
   Waraq sign-in screen and select the provider by name. If Paperless omits the
   client ID or discovery URL, enter the missing public value from your
   administrator. If the provider cannot support the setup, use password or
   API-token sign-in.

### Authentik example

Set **Client type** to **Public** on the existing provider. Register both
redirects as **Authorization** with **Strict** matching. For example, keep
`https://paperless.example.com/accounts/oidc/authentik/login/callback/` for the
web and add `dev.mhakmi.waraq://oidc-callback` for Waraq. Enable **Authorization
Code** and disable **Implicit** and **Hybrid** for this client. Select a
**Signing Key** and leave the **Encryption Key** unset. Use an authorization flow with a
Consent stage set to **Always require consent**.

Bind a policy to the application that requires a nonempty
`oauth_code_challenge` and an `oauth_code_challenge_method` of `S256` for
authorization code requests. Combine it with your existing access policies
so the S256 check is required for every allowed request. For example, use
**All** if each binding must pass. Check the existing Paperless configuration
for `OAUTH_PKCE_ENABLED` before applying the policy. See the
[Paperless integration guide](https://integrations.goauthentik.io/documentation/paperless-ngx/).
This setup was exercised with Authentik 2026.11.0 and Paperless-ngx 3.4.2.

## How the app signs in

Waraq uses the authorization code flow with S256 PKCE. It checks the callback
URI, state, and issuer when supplied or advertised, then exchanges the code
and sends the ID token to the
[Paperless Headless app endpoint](https://docs.paperless-ngx.com/api/#authorization).
Paperless verifies the identity and returns its API token, which Waraq checks
and stores through its existing sign-in flow. Waraq ends the temporary
Paperless Headless session before it accepts the API token. Its **Sign out**
action removes the account from the app. Your browser session at the identity
provider can still be active.

If Paperless requires an additional factor after OIDC sign-in, use its website
to complete sign-in and copy the API token from **My profile**.
