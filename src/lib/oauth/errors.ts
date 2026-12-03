/** OAuth 2.x error with an RFC 6749 §5.2 / RFC 7591 §3.2.2 error code. */
export class OAuthError extends Error {
  constructor(
    public readonly code: string,
    public readonly description: string,
    public readonly status = 400
  ) {
    super(`${code}: ${description}`);
  }

  toJSON() {
    return { error: this.code, error_description: this.description };
  }
}
