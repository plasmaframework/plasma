import type {RequestContext} from './package-router.js'
import type {Session} from './session.js'

type Context = RequestContext<any,any>
type Awaitable<T> = T | Promise<T>

/** Rotate the installed session after verifying the identity. */
export declare function completeAuth<C extends Context = RequestContext>(context: C): Session

interface Credentials<Input,Result> {
  parse(context: RequestContext): Awaitable<Input>
  verify(input: Input,context: RequestContext): Awaitable<Result | null>
}
export interface CredentialsAuthProvider<Input,Result,Name extends string = string>
  extends Credentials<Input,Result> {
  name: Name
}
export interface CredentialsAuthProviderOptions<Input,Result,Name extends string = 'password'>
  extends Credentials<Input,Result> {
  name?: Name
}
export declare function createCredentialsAuthProvider<Input,Result,Name extends string = 'password'>(
  options: CredentialsAuthProviderOptions<Input,Result,Name>
): CredentialsAuthProvider<Input,Result,Name>
export declare function verifyCredentials<C extends Context = RequestContext,Input = never,Result = never>(
  provider: CredentialsAuthProvider<Input,Result>,context: C
): Promise<Result | null>

/** Keep tokens on the server. An idToken is opaque and is never used in place of a userinfo response. */
export interface OAuthTokens {
  accessToken: string
  refreshToken?: string
  tokenType?: string
  expiresAt?: Date
  scope?: string[]
  idToken?: string
}
export interface OAuthAccount<Name extends string = string> {
  provider: Name
  providerAccountId: string
}
export interface OAuthResult<Profile,Name extends string = string,Tokens extends OAuthTokens = OAuthTokens> {
  account: OAuthAccount<Name>
  provider: Name
  tokens: Tokens
  profile: Profile
}
export interface OAuthTransaction {
  readonly state: string
  readonly codeVerifier: string
  readonly provider: string
  readonly returnTo?: string
  providerState?: string
}
declare const tokenType: unique symbol
export interface OAuthProvider<Profile,Name extends string = string,Tokens extends OAuthTokens = OAuthTokens> {
  name: Name
  readonly [tokenType]?: (tokens: Tokens) => Tokens
}
export interface OAuthProviderRuntime<Profile,Name extends string = string,Tokens extends OAuthTokens = OAuthTokens> {
  createAuthorizationURL(transaction: OAuthTransaction): Awaitable<URL>
  handleCallback(context: RequestContext,transaction: OAuthTransaction): Promise<OAuthResult<Profile,Name,Tokens>>
  refreshTokens?(tokens: Tokens): Promise<Tokens>
}
export declare function createOAuthProvider<Profile,Name extends string,Tokens extends OAuthTokens = OAuthTokens>(
  name: Name,runtime: OAuthProviderRuntime<Profile,Name,Tokens>
): OAuthProvider<Profile,Name,Tokens>

export interface FinishExternalAuthOptions { transactionKey?: string }
export interface StartExternalAuthOptions {
  transactionKey?: string
  returnTo?: string | null
}
export interface FinishedExternalAuthResult<Profile,Name extends string = string,Tokens extends OAuthTokens = OAuthTokens> {
  result: OAuthResult<Profile,Name,Tokens>
  returnTo?: string
}
export interface RefreshedExternalAuthResult<Name extends string = string,Tokens extends OAuthTokens = OAuthTokens> {
  provider: Name
  tokens: Tokens
}
export declare function startExternalAuth<C extends Context = RequestContext,Profile = never,
  Name extends string = string,Tokens extends OAuthTokens = OAuthTokens>(
  provider: OAuthProvider<Profile,Name,Tokens>,context: C,options?: StartExternalAuthOptions
): Promise<Response>
/** The callback consumes its transaction even on failure. Persist the session in either case. */
export declare function finishExternalAuth<C extends Context = RequestContext,Profile = never,
  Name extends string = string,Tokens extends OAuthTokens = OAuthTokens>(
  provider: OAuthProvider<Profile,Name,Tokens>,context: C,options?: FinishExternalAuthOptions
): Promise<FinishedExternalAuthResult<Profile,Name,Tokens>>
export declare function refreshExternalAuth<Profile = never,Name extends string = string,Tokens extends OAuthTokens = OAuthTokens>(
  provider: OAuthProvider<Profile,Name,Tokens>,tokens: NoInfer<Tokens>
): Promise<RefreshedExternalAuthResult<Name,Tokens>>

interface Client {
  clientId: string
  clientSecret: string
  redirectUri: URL | string
  scopes?: string[]
}
export interface OIDCAuthProviderMetadata {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  userinfo_endpoint?: string
  end_session_endpoint?: string
  jwks_uri?: string
  claims_supported?: string[]
  code_challenge_methods_supported?: string[]
  scopes_supported?: string[]
}
export interface OIDCAuthProfile {
  sub: string
  name?: string
  given_name?: string
  middle_name?: string
  family_name?: string
  preferred_username?: string
  nickname?: string
  email?: string
  email_verified?: boolean
  phone_number?: string
  phone_number_verified?: boolean
  profile?: string
  picture?: string
  website?: string
  gender?: string
  birthdate?: string
  zoneinfo?: string
  locale?: string
  updated_at?: string | number
  [claim: string]: unknown
}
interface OpenIDClient extends Client {
  authorizationParams?: Record<string,string | undefined>
}
export interface OIDCAuthProviderOptions<Profile extends OIDCAuthProfile = OIDCAuthProfile,Name extends string = 'oidc'>
  extends OpenIDClient {
  issuer: URL | string
  name?: Name
  metadata?: OIDCAuthProviderMetadata
  discoveryUrl?: URL | string
  mapProfile?(input: {
    context: RequestContext
    metadata: OIDCAuthProviderMetadata
    tokens: OAuthTokens
    claims: OIDCAuthProfile
  }): Awaitable<Profile>
}
export declare function createOIDCAuthProvider<Profile extends OIDCAuthProfile = OIDCAuthProfile,Name extends string = 'oidc'>(
  options: OIDCAuthProviderOptions<Profile,Name>
): OAuthProvider<Profile,Name>
export interface GoogleAuthProfile extends OIDCAuthProfile {}
export interface GoogleAuthProviderOptions extends OpenIDClient {}
export declare function createGoogleAuthProvider(options: GoogleAuthProviderOptions): OAuthProvider<GoogleAuthProfile,'google'>
export interface OktaAuthProfile extends OIDCAuthProfile {}
export interface OktaAuthProviderOptions extends Omit<OIDCAuthProviderOptions<OktaAuthProfile,'okta'>,'name'> {}
export declare function createOktaAuthProvider(options: OktaAuthProviderOptions): OAuthProvider<OktaAuthProfile,'okta'>
export interface MicrosoftAuthProfile extends OIDCAuthProfile {
  tid?: string
  oid?: string
  preferred_username?: string
}
export interface MicrosoftAuthProviderOptions extends Omit<OIDCAuthProviderOptions<MicrosoftAuthProfile,'microsoft'>,'name'|'issuer'> {
  tenant?: string
}
export declare function createMicrosoftAuthProvider(options: MicrosoftAuthProviderOptions): OAuthProvider<MicrosoftAuthProfile,'microsoft'>
export interface Auth0AuthProfile extends OIDCAuthProfile {
  nickname?: string
  updated_at?: string
}
export interface Auth0AuthProviderOptions extends Omit<OIDCAuthProviderOptions<Auth0AuthProfile,'auth0'>,'name'|'issuer'> {
  domain: string
}
export declare function createAuth0AuthProvider(options: Auth0AuthProviderOptions): OAuthProvider<Auth0AuthProfile,'auth0'>

export interface FacebookAuthProviderOptions extends Client {}
export interface FacebookAuthProviderPicture { data: {url: string} }
export interface FacebookAuthProfile {
  id: string
  name?: string
  email?: string
  picture?: FacebookAuthProviderPicture
}
export declare function createFacebookAuthProvider(options: FacebookAuthProviderOptions): OAuthProvider<FacebookAuthProfile,'facebook'>
export interface GitHubAuthProviderOptions extends Client {}
export interface GitHubAuthProviderEmail {
  email: string
  primary: boolean
  verified: boolean
  visibility?: string | null
}
export interface GitHubAuthProfile {
  id: number
  login: string
  name?: string | null
  email?: string | null
  avatar_url?: string
  html_url?: string
}
export declare function createGitHubAuthProvider(options: GitHubAuthProviderOptions): OAuthProvider<GitHubAuthProfile,'github'>
export interface XAuthProviderOptions extends Client {}
export interface XAuthProfile {
  id: string
  username: string
  name: string
  description?: string
  url?: string
  profile_image_url?: string
  verified?: boolean
}
export declare function createXAuthProvider(options: XAuthProviderOptions): OAuthProvider<XAuthProfile,'x'>

export {}
