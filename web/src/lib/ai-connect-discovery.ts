// Only these exact product destinations can receive the public MCP URL.
// Never build a redirect from query parameters or discovery document URLs.
export const cloudOrigins = { "Claude Desktop": "https://claude.ai", ChatGPT: "https://chatgpt.com" };
export type Features = { chat: boolean; remember: boolean; claude: boolean; chatGPT: boolean };

export function remoteEndpoint(enabled?: string, base?: string) {
  if (enabled !== "1" || !base || !/^https:\/\/[a-z0-9][a-z0-9.-]*(?::[1-9][0-9]{0,4})?\/?$/.test(base)) return null;
  try {
    return new URL(base).origin + "/connect/mcp";
  } catch {
    return null;
  }
}

// The browser checks only this origin, without cookies, redirects or user data.
export async function checkGateway(endpoint: string, origin: string, signal: AbortSignal): Promise<Features | false> {
  if (remoteEndpoint("1", origin) !== endpoint) return false;
  const options = { credentials: "omit", cache: "no-store", redirect: "error", signal } as const;
  const issuer = origin + "/connect/oauth";
  const resourceDoc = origin + "/.well-known/oauth-protected-resource/connect/mcp";
  const [probe, resource, server] = await Promise.all([
    fetch(endpoint, options),
    fetch(resourceDoc, options),
    fetch(origin + "/.well-known/oauth-authorization-server/connect/oauth", options),
  ]);
  if (probe.status !== 401 || !probe.headers.get("www-authenticate")?.includes('resource_metadata="' + resourceDoc + '"')
      || !resource.ok || !server.ok) return false;
  const [r, s] = await Promise.all([resource.json(), server.json()]);
  const valid = r?.resource === endpoint && Array.isArray(r.authorization_servers)
    && r.authorization_servers.length === 1 && r.authorization_servers[0] === issuer
    && s?.issuer === issuer && s.authorization_endpoint === issuer + "/authorize"
    && s.token_endpoint === issuer + "/token" && s.registration_endpoint === issuer + "/register"
    && Array.isArray(s.code_challenge_methods_supported) && s.code_challenge_methods_supported.includes("S256");
  if (!valid) return false;
  const origins = Array.isArray(s.henubci_redirect_origins) ? s.henubci_redirect_origins : [];
  return {
    chat: [r, s].every(doc => Array.isArray(doc.scopes_supported)
      && ["personal:read", "workspace:read", "tasks:chat"].every(scope => doc.scopes_supported.includes(scope))),
    remember: s.henubci_remember_days === 30,
    claude: origins.includes(cloudOrigins["Claude Desktop"]),
    chatGPT: origins.includes(cloudOrigins.ChatGPT),
  };
}
