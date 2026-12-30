import { z } from 'zod'
import { syncAccounts } from '@/server/sync'

const bodySchema = z.object({ accountIds: z.array(z.number().int().positive()).max(500) })

export const postSync = async (request: Request): Promise<Response> => {
  if (request.headers.get('sec-fetch-site') !== 'same-origin') return new Response(null, { status: 403 })
  const body = bodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return Response.json({ error: 'Pedido inválido' }, { status: 400 })
  await syncAccounts(body.data.accountIds)
  return Response.json({ ok: true })
}
