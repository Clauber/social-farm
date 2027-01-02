// @vitest-environment jsdom
import '@/test/dom'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterAll, expect, it, vi } from 'vitest'
import type { Result } from '@/lib/result'
import { loadScreen } from '@/lib/load-screen'
import { ReviewPage } from '@/pages/review'
import type { ReviewScreen } from '@/server/screens'
import { renderAt } from '@/test/render-at'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-review-page-'))
vi.stubEnv('UGC_DATA_DIR', dir)
vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '')
const { connectPanelServer } = await import('@/test/panel-server')
const { getDb } = await import('@/server/db')
const { applyDraftEvent, createDraft, getDraft, insertAccount, insertPersona, listVoiceExamples } = await import('@/server/store')
const { reviewScreen } = await import('@/server/screens')
const { generateDraftAction, saveOwnerDraftMediaAction } = await import('@/server/actions')
const valueOf = <T,>(result: Result<T>): T => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}
afterAll(() => { getDb().close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); rmSync(dir, { recursive: true }) })

it('edits, resubmits and approves through the real owner actions with voice feedback and history', async () => {
  const personaId = insertPersona('Ana', '')
  const otherId = insertPersona('Bia', '')
  const accountId = insertAccount(personaId, 'ana_exemplo', 'instagram')
  insertAccount(otherId, 'bia_exemplo', 'instagram')
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=', 'base64'))
  const image = new File([png], 'fixture.png', { type: 'image/png' })
  Object.defineProperty(image, 'arrayBuffer', { value: async () => png.buffer })
  const media = valueOf(await saveOwnerDraftMediaAction({ personaId, file: image }))
  expect(media).toEqual({ id: expect.stringMatching(new RegExp(`^drafts/${personaId}/[0-9a-f-]+\\.png$`)), type: 'image' })
  vi.stubEnv('EDITORIAL_VISION_URL', 'http://127.0.0.1:11434')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: { content: JSON.stringify({ draft: 'Texto original do modelo.' }) } })))
  const generated = valueOf(await generateDraftAction({ personaId, request: { kind: 'photo', context: { brief: 'Plantas pela manhã.', mediaNotes: 'Um vaso fictício.' } } }))
  const draft = valueOf(createDraft([personaId], {
    personaId, accountId, idempotencyKey: 'review-integration', modelText: generated.text,
    content: { kind: 'photo', payload: { caption: generated.text, media: [media] } },
  }, { role: 'owner' }))
  valueOf(applyDraftEvent([personaId], draft.id, draft.revision, 'submit', { role: 'owner' }))
  expect(reviewScreen([personaId]).personas).toEqual([{ id: personaId, name: 'Ana' }])
  expect(reviewScreen([personaId]).accounts).toEqual([{ id: accountId, personaId, handle: 'ana_exemplo' }])
  expect(reviewScreen([personaId]).livePublishing).toBe(false)
  vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '1')
  expect(reviewScreen([personaId]).livePublishing).toBe(true)
  vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '')
  connectPanelServer()
  renderAt(<ReviewPage />, '/revisao', ({ request }) => loadScreen<ReviewScreen>('/revisao', request.signal))
  await screen.findByRole('button', { name: 'Aprovar' })
  expect(getDraft([personaId], draft.id)).toMatchObject({ status: 'in_review', claimedAt: null, approvedRevision: null })
  fireEvent.click(screen.getByRole('button', { name: 'Editar texto' }))
  fireEvent.change(screen.getByLabelText('Texto do rascunho'), { target: { value: 'Texto revisado pelo dono.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Salvar texto' }))
  await screen.findByRole('button', { name: 'Enviar para revisão' })
  expect(getDraft([personaId], draft.id)).toMatchObject({ status: 'draft', finalText: 'Texto revisado pelo dono.', revision: 3 })
  fireEvent.click(screen.getByRole('button', { name: 'Enviar para revisão' }))
  await screen.findByRole('button', { name: 'Aprovar' })
  fireEvent.click(screen.getByRole('button', { name: 'Aprovar' }))
  fireEvent.change(screen.getByLabelText('Agendar para (opcional)'), { target: { value: '2030-06-20T10:30' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar aprovação' }))
  await waitFor(() => expect(within(screen.getByRole('list', { name: 'Rascunhos' })).getByText('Na fila')).toBeVisible())
  expect(getDraft([personaId], draft.id)).toMatchObject({
    status: 'queued', revision: 5, approvedRevision: 4, claimedAt: null,
    scheduledAt: new Date('2030-06-20T10:30').getTime() / 1000,
  })
  expect(screen.getByText('Conteúdo aprovado na revisão 4')).toBeVisible()
  fireEvent.click(screen.getByText('Saída do modelo'))
  expect(screen.getByText(generated.text)).toBeVisible()
  expect(listVoiceExamples([personaId])).toEqual([expect.objectContaining({ source: 'owner_edit', text: 'Texto revisado pelo dono.', modelText: generated.text })])
  expect(listVoiceExamples([otherId])).toEqual([])
  fireEvent.click(screen.getByText('Histórico de alterações'))
  expect(screen.getByText(/Editado/)).toBeVisible()
  expect(screen.getByText(/Aprovado/)).toBeVisible()
})

it('refuses owner uploads for a missing persona or mismatched file contents', async () => {
  const personaId = insertPersona('Upload de teste', '')
  const image = new File(['invalid image'], 'fixture.png', { type: 'image/png' })
  Object.defineProperty(image, 'arrayBuffer', { value: async () => new TextEncoder().encode('invalid image').buffer })
  expect(await saveOwnerDraftMediaAction({ personaId: 999999, file: image })).toMatchObject({ ok: false, code: 'not_found' })
  expect(await saveOwnerDraftMediaAction({ personaId, file: image })).toMatchObject({ ok: false, code: 'validation' })
  expect(await saveOwnerDraftMediaAction({ personaId, file: new File(['text'], 'fixture.txt', { type: 'text/plain' }) })).toMatchObject({ ok: false, code: 'validation' })
})
