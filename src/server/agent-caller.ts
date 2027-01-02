import { createHash, createPublicKey, type KeyObject, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { type EditorialScope, editorialScopeSchema } from '@/schemas/agent-editorial'

/** The MCP tool a scope must grant for each operation open over HTTP. Captures and every owner action have none. */
const TOOLS = {
  list: 'list_drafts', get: 'get_draft', create: 'create_draft', update: 'update_draft',
  submit: 'submit_draft', withdraw: 'withdraw_draft', voice: 'get_voice_profile', upload: 'upload_draft_media',
} as const
const SKEW_SECONDS = 5
const MAX_LIFE_SECONDS = 60

const configSchema = z.object({
  issuer: z.string().min(1),
  audience: z.string().min(1),
  organization: z.string().min(1),
  agents: z.array(z.string()).min(1),
  // The same value as the MCP's SOCIAL_FARM_MCP_SCOPES.
  scopes: z.record(z.string().regex(/^[\w-]{1,100}$/), editorialScopeSchema.omit({ agentId: true }).extend({ tools: z.array(z.enum(TOOLS)) })),
})
type CallerConfig = z.infer<typeof configSchema> & { publicKey: KeyObject, since: number }

const claimsSchema = z.object({
  iss: z.string(), aud: z.string(), org: z.string(), agent: z.string(), op: z.string(), sha: z.string(),
  iat: z.number(), exp: z.number(), jti: z.string().min(1).max(200),
})
const decode = (part: string): unknown => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))

type EditorialCaller = (statement: string | undefined, operation: string, body: Uint8Array) => EditorialScope

/**
 * mcp.mjs checks agentes.chat's statement, then signs one of its own for the request it sends here: the same `iss`,
 * `aud`, `org` and `agent`, plus the operation and a hash of the body. The panel holds only the public key, so nothing
 * that runs beside it can sign. Returns the scope from configuration, or throws with the reason. A statement passes once.
 */
const createEditorialCaller = ({ publicKey, issuer, audience, organization, agents, scopes, since }: CallerConfig): EditorialCaller => {
  const used = new Map<string, number>()
  return (statement, operation, body) => {
    const now = Date.now() / 1000
    const [header, payload, signature, ...rest] = statement?.split('.') ?? []
    if (!header || !payload || !signature || rest.length > 0) throw Error('malformed statement')
    if (!verify(null, Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url'))) throw Error('wrong signature')
    if ((decode(header) as { alg?: unknown } | null)?.alg !== 'EdDSA') throw Error('wrong algorithm')
    const parsed = claimsSchema.safeParse(decode(payload))
    if (!parsed.success) throw Error('malformed claims')
    const claims = parsed.data
    if (claims.iss !== issuer) throw Error('wrong issuer')
    if (claims.aud !== audience) throw Error('wrong audience')
    if (!(claims.iat < claims.exp && claims.exp > now - SKEW_SECONDS && claims.iat < now + SKEW_SECONDS && claims.exp - claims.iat <= MAX_LIFE_SECONDS))
      throw Error('expired statement')
    // A restart forgets which statements were used, so the ones from before it are refused.
    if (claims.iat < since) throw Error('statement from before the start')
    if (claims.org !== organization) throw Error('unknown workspace')
    const scope = Object.hasOwn(scopes, claims.agent) ? scopes[claims.agent] : undefined
    if (!agents.includes(claims.agent) || !scope) throw Error('agent not approved')
    if (claims.op !== operation) throw Error('statement for another operation')
    if (!Object.hasOwn(TOOLS, operation) || !scope.tools.includes(TOOLS[operation as keyof typeof TOOLS])) throw Error('operation not permitted')
    if (claims.sha !== createHash('sha256').update(body).digest('base64url')) throw Error('body differs from the statement')
    for (const [id, expires] of used) if (expires < now - SKEW_SECONDS) used.delete(id)
    if (used.has(claims.jti)) throw Error('statement already used')
    used.set(claims.jti, claims.exp)
    return { agentId: claims.agent, personaIds: scope.personaIds, accountIds: scope.accountIds }
  }
}

const ids = (value = '') => value.split(',').map((id) => id.trim()).filter(Boolean)

/** Null keeps the agent API closed: no key, or a configuration that does not hold. */
export const loadEditorialCaller = (env: NodeJS.ProcessEnv = process.env): EditorialCaller | null => {
  const file = env.SOCIAL_FARM_EDITORIAL_KEY_FILE?.trim()
  if (!file) return null
  try {
    const pem = readFileSync(file, 'utf8').trim()
    // Compose mounts /dev/null when the operator gave no key.
    if (!pem) return null
    if (pem.includes('PRIVATE KEY')) throw Error('the key file holds a private key; give the panel only the public key')
    const publicKey = createPublicKey(pem)
    if (publicKey.asymmetricKeyType !== 'ed25519') throw Error('the key is not Ed25519')
    const config = configSchema.safeParse({
      issuer: env.SOCIAL_FARM_MCP_ISSUER?.trim(), audience: env.SOCIAL_FARM_MCP_HOST?.trim(), organization: env.SOCIAL_FARM_MCP_ORGANIZATION?.trim(),
      agents: ids(env.SOCIAL_FARM_MCP_AGENTS), scopes: JSON.parse(env.SOCIAL_FARM_MCP_SCOPES || '{}'),
    })
    if (!config.success) throw Error('SOCIAL_FARM_MCP_ISSUER, _HOST, _ORGANIZATION, _AGENTS or _SCOPES is missing or invalid')
    // From the process start, not this module's: the panel loads it on the first request, which may be an agent's.
    return createEditorialCaller({ ...config.data, publicKey, since: Math.floor(Date.now() / 1000 - process.uptime()) + 1 })
  } catch (error) {
    console.error(`A API de agentes fica fechada: ${error instanceof Error ? error.message : 'configuração inválida'}`)
    return null
  }
}
