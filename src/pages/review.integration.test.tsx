// @vitest-environment jsdom
import '@/test/dom'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterAll, expect, it, vi } from 'vitest'
import { loadScreen } from '@/lib/load-screen'
import { ReviewPage } from '@/pages/review'
import type { ReviewScreen } from '@/server/screens'
import { renderAt } from '@/test/render-at'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-review-page-'))
vi.stubEnv('UGC_DATA_DIR', dir)
vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '')
const { connectPanelServer } = await import('@/test/panel-server')
const { getDb } = await import('@/server/db')
const { getDraft, insertAccount, insertPersona, listVoiceExamples, recordPublisherWorker } = await import('@/server/store')
const { reviewScreen } = await import('@/server/screens')
const { createDraftAction, saveOwnerDraftMediaAction, submitDraftAction } = await import('@/server/actions')
afterAll(() => { getDb().close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); rmSync(dir, { recursive: true }) })

it('generates, edits, creates, submits and approves through the real owner actions with before text', async () => {
  const personaId = insertPersona('Ana', '')
  const otherId = insertPersona('Bia', '')
  const accountId = insertAccount(personaId, 'ana_exemplo', 'instagram')
  insertAccount(otherId, 'bia_exemplo', 'instagram')
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=', 'base64'))
  const image = new File([png], 'fixture.png', { type: 'image/png' })
  Object.defineProperty(image, 'arrayBuffer', { value: async () => png.buffer })
  const generatedText = 'Texto original do modelo.'
  vi.stubEnv('EDITORIAL_VISION_URL', 'http://127.0.0.1:11434')
  expect(reviewScreen([personaId]).personas).toEqual([{ id: personaId, name: 'Ana' }])
  expect(reviewScreen([personaId]).accounts).toEqual([{ id: accountId, personaId, handle: 'ana_exemplo' }])
  expect(reviewScreen([personaId]).livePublishing).toBe(false)
  // The panel's own switch proves nothing; only a running worker that advertises live publishing does.
  vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '1')
  expect(reviewScreen([personaId]).livePublishing).toBe(false)
  vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '')
  recordPublisherWorker(process.pid, true)
  expect(reviewScreen([personaId]).livePublishing).toBe(true)
  recordPublisherWorker(process.pid, false)
  connectPanelServer()
  const panelFetch = fetch
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => url.startsWith('http://127.0.0.1:11434')
    ? Promise.resolve(Response.json({ message: { content: JSON.stringify({ draft: generatedText }) } }))
    : panelFetch(url, init))
  renderAt(<ReviewPage />, '/revisao', ({ request }) => loadScreen<ReviewScreen>('/revisao', request.signal))
  await screen.findByRole('button', { name: 'Novo rascunho' })
  fireEvent.click(screen.getByRole('button', { name: 'Novo rascunho' }))
  fireEvent.change(screen.getByLabelText('Contexto'), { target: { value: 'Um vaso fictício pela manhã.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Gerar texto' }))
  await screen.findByDisplayValue(generatedText)
  fireEvent.change(screen.getByLabelText('Legenda do rascunho'), { target: { value: 'Texto revisado pelo dono.' } })
  await waitFor(() => expect(screen.getByLabelText('Mídia do rascunho')).not.toBeDisabled())
  fireEvent.change(screen.getByLabelText('Mídia do rascunho'), { target: { files: [image] } })
  await screen.findByRole('img', { name: 'Mídia 1' })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Criar rascunho' })).not.toBeDisabled())
  fireEvent.click(screen.getByRole('button', { name: 'Criar rascunho' }))
  await screen.findByRole('button', { name: 'Enviar para revisão' })
  const draft = reviewScreen([personaId]).drafts[0]!
  expect(draft).toMatchObject({ status: 'draft', finalText: 'Texto revisado pelo dono.', modelText: generatedText, modelTextSource: 'model', createdBy: 'owner', revision: 1, claimedAt: null })
  expect('media' in draft.payload && draft.payload.media[0]?.id).toMatch(new RegExp('^drafts/' + personaId + '/'))
  fireEvent.click(screen.getByRole('button', { name: 'Enviar para revisão' }))
  await screen.findByRole('button', { name: 'Aprovar' })
  expect(getDraft([personaId], draft.id)).toMatchObject({ status: 'in_review', claimedAt: null, approvedRevision: null })
  fireEvent.click(screen.getByRole('button', { name: 'Aprovar' }))
  fireEvent.change(screen.getByLabelText('Agendar para (opcional)'), { target: { value: '2030-06-20T10:30' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar aprovação' }))
  await waitFor(() => expect(within(screen.getByRole('list', { name: 'Rascunhos' })).getByText('Na fila')).toBeVisible())
  expect(getDraft([personaId], draft.id)).toMatchObject({
    status: 'queued', revision: 3, approvedRevision: 2, claimedAt: null,
    scheduledAt: new Date('2030-06-20T10:30').getTime() / 1000,
  })
  expect(screen.getByText('Conteúdo aprovado na revisão 2')).toBeVisible()
  fireEvent.click(screen.getByText('Saída do modelo'))
  expect(screen.getByText(generatedText)).toBeVisible()
  expect(listVoiceExamples([personaId])).toEqual([expect.objectContaining({ source: 'owner_edit', text: 'Texto revisado pelo dono.', modelText: generatedText })])
  expect(listVoiceExamples([otherId])).toEqual([])
  fireEvent.click(screen.getByText('Histórico de alterações'))
  expect(screen.getByText('Criado')).toBeVisible()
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

it('approves an own-post reply only for manual posting and records the owner confirmation', async () => {
  const personaId = insertPersona('Resposta de teste', '')
  const accountId = insertAccount(personaId, 'resposta_exemplo', 'instagram')
  const created = await createDraftAction({ personaId, accountId, idempotencyKey: 'manual-reply', content: {
    kind: 'reply', payload: { ownPostUrl: 'https://example.com/our-post', commentAuthor: '@jardim_exemplo', commentText: 'Como cuidar do manjericão?', body: 'Regue quando a terra ficar seca.' },
  } })
  if (!created.ok) throw new Error(created.error)
  const draft = created.value
  await submitDraftAction({ personaId, draftId: draft.id, revision: draft.revision })
  connectPanelServer()
  renderAt(<ReviewPage />, '/revisao', ({ request }) => loadScreen<ReviewScreen>('/revisao', request.signal))
  await screen.findByRole('button', { name: 'Aprovar' })
  fireEvent.click(screen.getByRole('button', { name: 'Aprovar' }))
  expect(screen.queryByLabelText('Agendar para (opcional)')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar aprovação' }))
  await screen.findByRole('button', { name: 'Copiar texto' })
  expect(getDraft([personaId], draft.id)).toMatchObject({ status: 'ready_for_owner', scheduledAt: null, claimedAt: null })
  fireEvent.click(screen.getByRole('button', { name: 'Marcar como postado' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar postagem manual' }))
  await waitFor(() => expect(getDraft([personaId], draft.id)).toMatchObject({ status: 'posted_by_owner', claimedAt: null, shareTappedAt: null }))
})
