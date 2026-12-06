/**
 * OAuth 2.0 Authorization Server Metadata (RFC 8414) and Protected Resource
 * Metadata (RFC 9728) builders, as required by the MCP authorization spec.
 */

export interface AuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
  response_types: string[];
  grant_types: string[];
  code_challenge_methods: string[];
  token_endpoint_auth_methods: string[];
  scopes_supported: string[];
  service_documentation?: string;
}

export interface ProtectedResourceMetadata {
  resource: string;
  authorization_servers: string[];
  scopes_supported: string[];
  bearer_methods_supported: string[];
  resource_documentation?: string;
}

export function buildAuthorizationServerMetadata(input: {
  issuer: string;
  scopesSupported: string[];
  serviceDocumentation?: string;
}): AuthorizationServerMetadata {
  const issuer = input.issuer.replace(/\/$/, "");
  const metadata: AuthorizationServerMetadata = {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`,
    response_types: ["code"],
    grant_types: ["authorization_code", "refresh_token"],
    code_challenge_methods: ["S256"],
    token_endpoint_auth_methods: ["none", "client_secret_post"],
    scopes_supported: input.scopesSupported,
  };
  if (input.serviceDocumentation) {
    metadata.service_documentation = input.serviceDocumentation;
  }
  return metadata;
}

export function buildProtectedResourceMetadata(input: {
  resource: string;
  authorizationServers: string[];
  scopesSupported: string[];
  serviceDocumentation?: string;
}): ProtectedResourceMetadata {
  const metadata: ProtectedResourceMetadata = {
    resource: input.resource,
    authorization_servers: input.authorizationServers,
    scopes_supported: input.scopesSupported,
    bearer_methods_supported: ["header"],
  };
  if (input.serviceDocumentation) {
    metadata.resource_documentation = input.serviceDocumentation;
  }
  return metadata;
}
