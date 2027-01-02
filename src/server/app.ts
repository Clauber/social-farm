import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { decodeArguments } from '@/lib/action-body'
import { readPeriod, toDays } from '@/lib/filters'
import type { Result } from '@/lib/result'
import type { EditorialScope } from '@/schemas/agent-editorial'
import * as actions from '@/server/actions'
import { loadEditorialCaller } from '@/server/agent-caller'
import { agentEditorial } from '@/server/agent-editorial'
import { EDITORIAL_BODY_MAX_BYTES } from '@/server/draft-media'
import { postWarmup } from '@/server/routes/aquecimentos'
import { getPhone, getPhoneLog, getPhoneScreen, postPhone } from '@/server/routes/iphone'
import { getMedia } from '@/server/routes/media'
import { getDraftMedia } from '@/server/routes/draft-media'
import { postSync } from '@/server/routes/sync'
import { devicesScreen, editorialScreen, homeScreen, panelScreen, personaScreen, reviewScreen, warmupAccountScreen, warmupScreen } from '@/server/screens'
import { listPersonas } from '@/server/store'

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])

const reject = (status: number, error: string): Response => Response.json({ error }, { status })

const screen = (data: object | null): Response => (data ? Response.json(data) : reject(404, 'Não encontrado.'))

const daysOf = ({ req }: Context): number | null => toDays(readPeriod(new URL(req.url).searchParams))

export const app = new Hono()

// Um site malicioso pode apontar o próprio domínio para 127.0.0.1; o endereço pedido denuncia a troca.
app.use(async ({ req }, next) => {
  if (!LOCAL_HOSTS.has(new URL(req.url).hostname)) return reject(403, 'Acesso local necessário.')
  await next()
})

// Só abre com a chave pública do MCP configurada. Quem chama e o escopo vêm da assinatura, nunca do corpo. Veja docs/android.md.
const editorialCaller = loadEditorialCaller()
app.post('/api/agent/editorial/:operation', bodyLimit({ maxSize: EDITORIAL_BODY_MAX_BYTES }), async ({ req }) => {
  if (!editorialCaller) return reject(403, 'A API de agentes está fechada.')
  const operation = req.param('operation')
  const body = new Uint8Array(await req.arrayBuffer())
  let scope: EditorialScope
  try {
    scope = editorialCaller(req.header('x-social-farm-caller'), operation, body)
  } catch (error) {
    console.warn(`Chamada de agente recusada em ${operation}: ${error instanceof Error ? error.message : 'erro'}`)
    return reject(403, 'Chamada de agente recusada.')
  }
  let input: unknown
  try { input = JSON.parse(new TextDecoder().decode(body)) } catch { return reject(400, 'JSON inválido.') }
  return Response.json(await agentEditorial(scope, operation, input))
})
app.all('/api/agent/editorial/*', () => reject(403, 'A API de agentes está fechada.'))

app.get('/api/telas/painel', () => screen(panelScreen()))
app.get('/api/telas/inicio', (context) => screen(homeScreen(daysOf(context))))
app.get('/api/telas/personas/:id', (context) => screen(personaScreen(context.req.param('id'), daysOf(context))))
app.get('/api/telas/aquecimento', () => screen(warmupScreen()))
app.get('/api/telas/aparelhos', async () => screen(await devicesScreen()))
app.get('/api/telas/editorial', () => screen(editorialScreen()))
app.get('/api/telas/revisao', () => screen(reviewScreen(listPersonas().map(({ id }) => id))))
app.get('/api/telas/aquecimento/:id', ({ req }) => screen(warmupAccountScreen(req.param('id'))))

/** Muda quando o painel fecha e abre de novo; a tela usa para saber que a atualização terminou. */
app.get('/api/processo', () => Response.json({ pid: process.pid }))

/** Toda função exportada por `actions.ts` fica disponível aqui, só para as páginas do próprio painel. */
app.post('/api/acoes/:name', async ({ req }) => {
  if (req.header('sec-fetch-site') !== 'same-origin') return reject(403, 'Origem não permitida.')
  const name = req.param('name')
  if (!Object.hasOwn(actions, name)) return reject(404, 'Essa ação não existe.')
  const action = actions[name as keyof typeof actions] as (...args: unknown[]) => Promise<Result<unknown>>
  return Response.json(await action(...decodeArguments(await req.raw.formData())))
})

app.post('/api/aquecimentos', ({ req }) => postWarmup(req.raw))
app.get('/api/iphone', ({ req }) => getPhone(req.raw))
app.get('/api/iphone/tela', ({ req }) => getPhoneScreen(req.raw))
app.get('/api/iphone/log/:id', ({ req }) => getPhoneLog(req.raw, req.param('id')))
app.post('/api/iphone', ({ req }) => postPhone(req.raw))
app.post('/api/sync', ({ req }) => postSync(req.raw))
app.get('/media/drafts/:personaId/:file', ({ req }) => getDraftMedia(req.param('personaId'), req.param('file'), req.header('range')))
app.get('/media/:name', ({ req }) => getMedia(req.param('name')))
