export interface AuthUser {
  userId: string;
  sessionId: string;
  address: string;
}

export interface AccessPayload extends AuthUser {
  typ: 'access';
  sub: string;
  sid: string;
}

export interface RefreshPayload {
  typ: 'refresh';
  sub: string;
  sid: string;
  address: string;
  family: string;
}

export interface VerifyInput {
  message: string;
  signature: string;
}

export interface NonceResponse {
  nonce: string;
  domain: string;
  uri: string;
  issuedAt: string;
  statement: string;
}
