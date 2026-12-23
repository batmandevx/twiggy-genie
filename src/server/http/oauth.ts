import { randomBytes, randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { InvalidGrantError, InvalidRequestError, UnsupportedGrantTypeError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { AuthorizationParams, OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { OAuthClientInformationFull, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Db } from '../db.ts';
import { AppError } from '../domain/errors.ts';
import { issueToken, resolveToken, revokeToken, sha256 } from '../domain/users.ts';

const TOKEN_TTL_MS = 30 * 86_400_000;
const REQUEST_TTL_MS = 10 * 60_000;
const CODE_TTL_MS = 60_000;
const secret = () => randomBytes(32).toString('base64url');
const inFuture = (ms: number) => new Date(Date.now() + ms).toISOString();

/**
 * OAuth 2.1 for MCP clients: they register themselves, the user signs in and allows them, and they get the same kind
 * of token a pasted key is. The SDK's router handles the protocol (PKCE, exact redirect matching, metadata).
 */
export class TwiggyOAuth implements OAuthServerProvider {
  constructor(private db: Db, private mcpUrl: string) {}

  clientsStore = {
    getClient: async (id: string): Promise<OAuthClientInformationFull | undefined> => (await this.db.query('SELECT data FROM oauth_clients WHERE client_id=$1', [id]))[0]?.data,
    registerClient: async (client: Omit<OAuthClientInformationFull, 'client_id' | 'client_id_issued_at'>): Promise<OAuthClientInformationFull> => {
      const full = { ...client, client_id: randomUUID(), client_id_issued_at: Math.floor(Date.now() / 1000) };
      await this.db.query('INSERT INTO oauth_clients (client_id,data) VALUES ($1,$2)', [full.client_id, JSON.stringify(full)]);
      return full;
    },
  };

  /** Parks the request and sends the user to our own sign-in and consent page. */
  async authorize(client: OAuthClientInformationFull, p: AuthorizationParams, res: Response): Promise<void> {
    this.checkResource(p.resource);
    const request = secret();
    await this.db.query('DELETE FROM oauth_grants WHERE expires_at < now()');
    await this.db.query('INSERT INTO oauth_grants (request_hash,client_id,redirect_uri,code_challenge,state,expires_at) VALUES ($1,$2,$3,$4,$5,$6)', [
      sha256(request), client.client_id, p.redirectUri, p.codeChallenge, p.state ?? null, inFuture(REQUEST_TTL_MS),
    ]);
    res.redirect(302, `/connect?request=${request}`);
  }
  private checkResource(resource?: URL) {
    if (resource && resource.href.replace(/\/$/, '') !== this.mcpUrl) throw new InvalidRequestError('Unknown resource');
  }

  private async waiting(request: string) {
    const [g] = await this.db.query(
      `SELECT g.*, c.data->>'client_name' AS client_name FROM oauth_grants g JOIN oauth_clients c USING (client_id)
       WHERE request_hash=$1 AND code_hash IS NULL AND expires_at>now()`,
      [sha256(request)],
    );
    if (!g) throw new AppError('REQUEST_EXPIRED', 'This sign-in request has expired. Go back to your assistant and connect again.', 410);
    return g;
  }
  /** The name is whatever the client claims, so the page also shows where the user will be sent. */
  async describe(request: string) {
    const g = await this.waiting(request);
    const to = new URL(g.redirect_uri);
    return { client: String(g.client_name || 'An unnamed app').slice(0, 60), destination: to.host || to.protocol };
  }
  async decide(request: string, userId: string, allow: boolean): Promise<string> {
    const g = await this.waiting(request);
    const url = new URL(g.redirect_uri);
    if (g.state) url.searchParams.set('state', g.state);
    if (!allow) {
      await this.db.query('DELETE FROM oauth_grants WHERE request_hash=$1', [g.request_hash]);
      url.searchParams.set('error', 'access_denied');
      return url.href;
    }
    const code = secret();
    const hit = await this.db.query('UPDATE oauth_grants SET user_id=$2,code_hash=$3,expires_at=$4 WHERE request_hash=$1 AND code_hash IS NULL RETURNING 1 AS x', [g.request_hash, userId, sha256(code), inFuture(CODE_TTL_MS)]);
    if (!hit.length) throw new AppError('REQUEST_EXPIRED', 'This request was already answered.', 410);
    url.searchParams.set('code', code);
    return url.href;
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string): Promise<string> {
    const [g] = await this.db.query('SELECT code_challenge FROM oauth_grants WHERE code_hash=$1 AND client_id=$2 AND expires_at>now()', [sha256(code), client.client_id]);
    if (!g) throw new InvalidGrantError('Invalid or expired code');
    return g.code_challenge;
  }
  async exchangeAuthorizationCode(client: OAuthClientInformationFull, code: string, _verifier?: string, redirectUri?: string, resource?: URL): Promise<OAuthTokens> {
    this.checkResource(resource);
    // Deleting is what makes the code single-use, even if two exchanges race.
    const [g] = await this.db.query('DELETE FROM oauth_grants WHERE code_hash=$1 AND client_id=$2 AND expires_at>now() RETURNING user_id,redirect_uri', [sha256(code), client.client_id]);
    if (!g || (redirectUri && redirectUri !== g.redirect_uri)) throw new InvalidGrantError('Invalid or expired code');
    const { token } = await issueToken(this.db, g.user_id, 'mcp', (client.client_name || 'Connected app').slice(0, 60), TOKEN_TTL_MS);
    return { access_token: token, token_type: 'Bearer', expires_in: TOKEN_TTL_MS / 1000 };
  }
  async exchangeRefreshToken(): Promise<OAuthTokens> {
    throw new UnsupportedGrantTypeError('Sign in again to get a new token');
  }
  async verifyAccessToken(token: string) {
    const hit = await resolveToken(this.db, token);
    if (!hit || hit.kind !== 'mcp') throw new InvalidGrantError('Invalid token');
    return { token, clientId: 'twiggy', scopes: [] };
  }
  async revokeToken(_client: OAuthClientInformationFull, r: { token: string }) {
    await revokeToken(this.db, r.token);
  }
}
