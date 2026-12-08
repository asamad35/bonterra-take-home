# Production security

How an HTTP-hosted version of this server would work with an existing OAuth authorization provider. This explains the design only: OAuth is not implemented in this exercise.

---

## In one picture

```
 This exercise:  STAFF_ID (set by the launcher)   -->  staff row  -->  role + nonprofit
 Production:     access token (on every request)  -->  check it   -->  staff row  -->  role + nonprofit
```

Only the first step of the pipeline changes. Roles, nonprofit boundaries, tools and the database stay as specified.

---

## Who is involved

| Who                        | Example                          | Job                                             |
|----------------------------|----------------------------------|-------------------------------------------------|
| Client                     | An AI assistant used by a staff member | Does all the running around               |
| MCP server                 | This server                      | Says where to get a token, then checks tokens   |
| Authorization provider     | The organization's existing login system | Logs the person in and issues the token |

The MCP server never sees a password and never issues a token.

---

## 1. Integrating with the provider: the flow

```
 1. Client  -->  Server     "run this tool"                      (no token)
    Server  -->  Client     401 + a link to the server's own info page

 2. Client  -->  Server     reads that page
    Server  -->  Client     "tokens for me are issued by login.company.com"

 3. Client  -->  Provider   opens the provider's login page; the person signs in
    Provider -> Client      an access token made for THIS server

 4. Client  -->  Server     "run this tool" + the token
    Server                  checks the token, finds the staff member, runs the tool
```

What the server sends in step 1 and step 2:

```
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer resource_metadata="https://mcp.example.org/.well-known/oauth-protected-resource"
```

```json
{ "resource": "https://mcp.example.org/mcp", "authorization_servers": ["https://login.company.com"] }
```

After step 3 the client sends the token with every request. The server checks it every time; it does not remember earlier requests.

---

## 2. Validating access tokens

### What a token looks like

Three parts separated by dots. The first two are readable text in an encoded form; the third is the provider's signature over the first two.

```
 eyJhbGciOiJSUzI1NiIs...  .  eyJpc3MiOiJodHRwczovL2...  .  SWDLUmD4NU4GtY-VGu6L...
        header                        payload                      signature
```

Decoded:

```json
// header
{ "alg": "RS256", "kid": "key-2026-12" }

// payload
{
  "iss": "https://login.company.com",        // who issued it
  "sub": "user-8841",                        // who the person is
  "aud": "https://mcp.example.org/mcp",      // which server it is for
  "exp": 1796760000,                         // when it expires
  "scope": "funding:read funding:write"      // what it may be used for
}
```

Anyone can read a token. Nobody can change one: the provider signs it with a private key, and the server verifies the signature with the provider's public key. If a single character of the payload is changed, the signature no longer matches.

### The checks, on every request

| # | Check     | Question                                             | If not      |
|---|-----------|------------------------------------------------------|-------------|
| 1 | Signature | Does it verify with the provider's public key?       | 401         |
| 2 | Issuer    | Is `iss` our provider?                               | 401         |
| 3 | Audience  | Is `aud` this server?                                | 401         |
| 4 | Expiry    | Is `exp` in the future?                              | 401         |
| 5 | Scope     | Does `scope` allow this kind of operation?           | 403         |

Check 3 matters most. Without it, a token the same provider issued for a different application would be accepted here.

---

## 3. Mapping the caller to nonprofit and permissions

```
 token: iss + sub   -->   staff_identities table   -->   staff row   -->   role + nonprofit
```

| Rule | Reason |
|------|--------|
| A new table links the provider's `(iss, sub)` to one `staff.id` | The token says who the person is. Our data says what they may do |
| Role and nonprofit come from **our** database on every request, never from the token | Removing someone takes effect immediately; a token cannot carry old permissions |
| A valid token with no linked staff record gets 403 | The person is known, but is not a member of any nonprofit |
| Scope is a coarse gate; the staff role is the business gate | A case worker whose token says `funding:write` still cannot approve |

From here on the caller is `{ staffId, role, nonprofitId }`, exactly as in this exercise.

---

## Rules that still hold

- HTTPS only. Tokens are never written to logs.
- The server never forwards a caller's token to another service.
- Tool arguments, prompts and stored text cannot change identity, role or nonprofit (`AUTH-3`).
- The order of checks is unchanged: identity, role, input, then the tool (`SYS-8`).

The pinned MCP SDK provides the building blocks for this (token verification against an expected audience, the info page, scope checks), so the change is confined to how the caller is resolved.
