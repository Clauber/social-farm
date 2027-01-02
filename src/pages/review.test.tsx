// @vitest-environment jsdom
import '@/test/dom'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as actions from '@/lib/actions'
import { draftFailure, type Draft, type DraftContent, type DraftKind, type DraftStatus } from '@/lib/drafts'
import { success } from '@/lib/result'
import { ReviewPage } from '@/pages/review'
import type { ReviewScreen } from '@/server/screens'
import { renderAt } from '@/test/render-at'

vi.mock('@/lib/actions', () => ({
  dryRunDraftAction: vi.fn(), capturePostAction: vi.fn(),
  generateDraftAction: vi.fn(), approveDraftAction: vi.fn(), createDraftAction: vi.fn(), saveOwnerDraftMediaAction: vi.fn(), editDraftAction: vi.fn(), markDraftPostedAction: vi.fn(),
  rejectDraftAction: vi.fn(), requeueDraftAction: vi.fn(), requestDraftChangesAction: vi.fn(),
  resolveDraftPublishedAction: vi.fn(), submitDraftAction: vi.fn(), withdrawDraftApprovalAction: vi.fn(),
}))

let data: ReviewScreen
const bodies: Record<DraftKind, DraftContent> = {
  photo: { kind: 'photo', payload: { caption: 'Uma manhã na horta.', media: [{ id: 'drafts/1/photo.png', type: 'image' }] } },
  carousel: { kind: 'carousel', payload: { caption: 'Duas ideias para o jardim.', media: [{ id: 'drafts/1/first.png', type: 'image' }, { id: 'drafts/1/second.png', type: 'image' }] } },
  reel: { kind: 'reel', payload: { caption: 'Um minuto no jardim.', media: [{ id: 'drafts/1/reel.mp4', type: 'video' }] } },
  story: { kind: 'story', payload: { caption: 'Bastidores do dia.', media: [{ id: 'drafts/1/story.mp4', type: 'video' }] } },
  comment: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/other-post', body: 'Que jardim bonito!' } },
  reply: { kind: 'reply', payload: { ownPostUrl: 'https://example.com/our-post', commentAuthor: '@jardim_exemplo', commentText: 'Como você cuida das plantas?', body: 'Eu rego pela manhã.' } },
}
const seed = (kind: DraftKind = 'photo', status: DraftStatus = 'in_review', personaId = 1): Draft => {
  const content = structuredClone(bodies[kind])
  const text = 'body' in content.payload ? content.payload.body : content.payload.caption
  const draft: Draft = {
    ...content, id: data.drafts.length + 1, personaId, accountId: personaId, status,
    modelText: text, modelTextSource: 'model', finalText: text, revision: 1, approvedRevision: null, idempotencyKey: 'fixture-' + data.drafts.length,
    createdBy: 'agent:0d9167f5-3e39-46fd-8da3-bd1c8c455ff8', claimedAt: null, attemptId: null,
    deviceId: null, shareTappedAt: null, platformUrl: null, error: null, scheduledAt: null,
    createdAt: 1700000000, updatedAt: 1700000000,
  }
  data.drafts.push(draft)
  data.events[draft.id] = [{ id: draft.id, draftId: draft.id, event: 'submit', actor: draft.createdBy, fromStatus: 'draft', toStatus: status, note: 'Pronto para revisão.', at: 1700000000 }]
  return draft
}
const show = () => renderAt(<ReviewPage />, '/revisao', () => structuredClone(data))
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const input = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const queue = () => within(screen.getByRole('list', { name: 'Rascunhos' }))
const select = (kind: string, id: number, persona = 'Ana') => click(`Revisar ${kind} #${id} de ${persona}`)
const expectAction = async (action: ReturnType<typeof vi.fn>, draft: Draft, extra = {}) => {
  await waitFor(() => expect(action).toHaveBeenCalledWith({ personaId: draft.personaId, draftId: draft.id, revision: draft.revision, ...extra }))
}
const update = (draftId: number, fields: Partial<Draft>) => {
  const draft = data.drafts.find(({ id }) => id === draftId)!
  const updated = { ...draft, ...fields, revision: draft.revision + 1 } as Draft
  data.drafts = data.drafts.map((item) => item.id === draftId ? updated : item)
  return success(updated)
}

beforeEach(() => {
  vi.clearAllMocks()
  data = { drafts: [], livePublishing: false, personas: [{ id: 1, name: 'Ana' }, { id: 2, name: 'Bia' }], accounts: [{ id: 1, personaId: 1, handle: 'ana_exemplo' }, { id: 2, personaId: 2, handle: 'bia_exemplo' }], events: {} }
  vi.mocked(actions.approveDraftAction).mockImplementation(async ({ draftId }) => update(draftId, { status: ['comment', 'reply'].includes(data.drafts.find(({ id }) => id === draftId)!.kind) ? 'ready_for_owner' : 'queued' }))
  vi.mocked(actions.rejectDraftAction).mockImplementation(async ({ draftId }) => update(draftId, { status: 'rejected' }))
  vi.mocked(actions.requestDraftChangesAction).mockImplementation(async ({ draftId }) => update(draftId, { status: 'draft' }))
  vi.mocked(actions.requeueDraftAction).mockImplementation(async ({ draftId }) => update(draftId, { status: 'queued', error: null }))
  vi.mocked(actions.markDraftPostedAction).mockImplementation(async ({ draftId }) => update(draftId, { status: 'posted_by_owner' }))
  vi.mocked(actions.resolveDraftPublishedAction).mockImplementation(async ({ draftId, platformUrl }) => update(draftId, { status: 'published', platformUrl, error: null }))
  vi.mocked(actions.submitDraftAction).mockImplementation(async ({ draftId }) => update(draftId, { status: 'in_review' }))
  vi.mocked(actions.withdrawDraftApprovalAction).mockImplementation(async ({ draftId }) => update(draftId, { status: 'in_review' }))
  vi.mocked(actions.createDraftAction).mockImplementation(async ({ personaId, accountId, content, modelText }) => {
    const typed = content as DraftContent
    const draft = seed(typed.kind, 'draft', personaId)
    Object.assign(draft, typed, { accountId, createdBy: 'owner', modelText: modelText ?? '', modelTextSource: modelText ? 'model' : 'manual', finalText: 'body' in typed.payload ? typed.payload.body : typed.payload.caption })
    return success(draft)
  })
  vi.mocked(actions.saveOwnerDraftMediaAction).mockImplementation(async ({ personaId, file }) => success({
    id: `drafts/${personaId}/${file.name}`, type: file.type.startsWith('video/') ? 'video' : 'image',
  }))
  vi.mocked(actions.generateDraftAction).mockImplementation(async ({ personaId, request }) => success({ personaId, kind: request.kind, text: 'Texto original do modelo.', model: 'fixture-model', isModelOutput: true }))
  vi.mocked(actions.editDraftAction).mockImplementation(async ({ draftId, content }) => {
    const typed = content as DraftContent
    return update(draftId, { ...typed, finalText: 'body' in typed.payload ? typed.payload.body : typed.payload.caption, status: 'draft' })
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('orders the unified queue by owner attention, phone queue, manual work and history', async () => {
  seed('photo', 'published')
  seed('comment', 'ready_for_owner')
  seed('reel', 'publishing')
  seed('photo', 'queued')
  seed('photo', 'failed')
  seed('photo', 'needs_check')
  seed('story', 'in_review')
  show()
  await screen.findByRole('list', { name: 'Rascunhos' })
  expect(queue().getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
    'Revisar Story #7 de Ana', 'Revisar Foto #6 de Ana', 'Revisar Foto #5 de Ana',
    'Revisar Foto #4 de Ana', 'Revisar Reel #3 de Ana', 'Revisar Comentário #2 de Ana', 'Revisar Foto #1 de Ana',
  ])
  expect(screen.getByRole('heading', { name: 'Story #7' })).toBeVisible()
  expect(document.title).toBe('Revisão · Social Farm')
})

it('combines persona, format and status filters, and clears an empty result', async () => {
  seed('photo', 'in_review')
  seed('carousel', 'in_review', 2)
  seed('photo', 'failed', 2)
  show()
  await screen.findByRole('list', { name: 'Rascunhos' })
  input('Persona', '2')
  expect(queue().getAllByRole('button')).toHaveLength(2)
  input('Formato', 'photo')
  expect(queue().getAllByRole('button')).toHaveLength(1)
  input('Status', 'in_review')
  expect(screen.getByText('Nenhum rascunho com estes filtros.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Aprovar' })).toBeNull()
  click('Limpar filtros')
  expect(queue().getAllByRole('button')).toHaveLength(3)
})

it('shows the empty queue with guidance', async () => {
  show()
  expect(await screen.findByText(/Nenhum rascunho ainda/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Aprovar' })).toBeNull()
})

it('renders photo and carousel media, caption, navigation and the Vee label', async () => {
  const photo = seed('photo')
  const carousel = seed('carousel')
  show()
  await screen.findByRole('list', { name: 'Rascunhos' })
  select('Foto', photo.id)
  const preview = within(screen.getByRole('region', { name: 'Prévia de Foto' }))
  expect(preview.getByRole('img')).toHaveAttribute('src', '/media/drafts/1/photo.png')
  expect(preview.getByRole('img').parentElement).toHaveClass('aspect-[4/5]')
  expect(preview.getByText(/Uma manhã na horta/)).toBeVisible()
  expect(screen.getByText(/Criado por Vee/)).toBeVisible()
  expect(preview.getAllByText('@ana_exemplo')).toHaveLength(2)
  select('Carrossel', carousel.id)
  expect(screen.getByRole('img', { name: 'Carrossel, item 1' })).toHaveAttribute('src', '/media/drafts/1/first.png')
  click('Próximo item')
  expect(screen.getByRole('img', { name: 'Carrossel, item 2' })).toHaveAttribute('src', '/media/drafts/1/second.png')
  expect(screen.getByText('2 / 2')).toBeVisible()
  click('Ver item 1')
  expect(screen.getByRole('button', { name: 'Ver item 1' })).toHaveAttribute('aria-pressed', 'true')
})

it.each(['reel', 'story'] as const)('renders %s as a muted portrait video', async (kind) => {
  seed(kind)
  show()
  const preview = await screen.findByRole('region', { name: `Prévia de ${kind === 'reel' ? 'Reel' : 'Story'}` })
  const video = preview.querySelector('video')!
  expect(video).toHaveAttribute('src', `/media/drafts/1/${kind}.mp4`)
  expect(video.muted).toBe(true)
  expect(video.controls).toBe(true)
  expect(video.parentElement).toHaveClass('aspect-[9/16]')
})

it('renders comments and replies as threads with the target and quoted comment', async () => {
  const comment = seed('comment')
  seed('reply')
  show()
  const reply = within(await screen.findByRole('region', { name: 'Prévia de Resposta' }))
  expect(reply.getByRole('link', { name: 'Post da nossa conta' })).toHaveAttribute('href', 'https://example.com/our-post')
  expect(reply.getByText('Como você cuida das plantas?')).toBeVisible()
  expect(reply.getByText('@jardim_exemplo')).toBeVisible()
  expect(reply.getByText('Eu rego pela manhã.')).toBeVisible()
  select('Comentário', comment.id)
  const preview = within(screen.getByRole('region', { name: 'Prévia de Comentário' }))
  expect(preview.getByRole('link', { name: 'Post de outra conta' })).toHaveAttribute('href', 'https://example.com/other-post')
  expect(preview.getByText('Que jardim bonito!')).toBeVisible()
})

it('approves immediately with the displayed revision and refreshes the queue', async () => {
  const draft = seed()
  show()
  await screen.findByRole('button', { name: 'Aprovar' })
  click('Aprovar')
  expect(screen.getByLabelText('Agendar para (opcional)')).toHaveValue('')
  click('Confirmar aprovação')
  await expectAction(vi.mocked(actions.approveDraftAction), draft, { scheduledAt: null })
  await waitFor(() => expect(queue().getByText('Na fila')).toBeVisible())
  expect(screen.queryByRole('button', { name: 'Aprovar' })).toBeNull()
})

it('approves with a local schedule converted to seconds', async () => {
  const draft = seed()
  show()
  await screen.findByRole('button', { name: 'Aprovar' })
  click('Aprovar')
  input('Agendar para (opcional)', '2030-06-20T10:30')
  click('Confirmar aprovação')
  await expectAction(vi.mocked(actions.approveDraftAction), draft, { scheduledAt: new Date('2030-06-20T10:30').getTime() / 1000 })
})

it('rejects after confirmation and refreshes the list', async () => {
  const draft = seed()
  show()
  await screen.findByRole('button', { name: 'Rejeitar' })
  click('Rejeitar')
  click('Confirmar rejeição')
  await expectAction(vi.mocked(actions.rejectDraftAction), draft)
  await waitFor(() => expect(queue().getByText('Rejeitado')).toBeVisible())
})

it('requires a changes note, requests changes and refreshes the list', async () => {
  const draft = seed()
  show()
  await screen.findByRole('button', { name: 'Solicitar alterações' })
  click('Solicitar alterações')
  click('Enviar solicitação')
  expect(await screen.findByText('Informe uma observação.')).toBeVisible()
  expect(actions.requestDraftChangesAction).not.toHaveBeenCalled()
  input('Observação para a criadora', 'Encurte a abertura.')
  click('Enviar solicitação')
  await expectAction(vi.mocked(actions.requestDraftChangesAction), draft, { note: 'Encurte a abertura.' })
  await waitFor(() => expect(queue().getByText('Rascunho')).toBeVisible())
})

it('saves an owner edit and submits the new revision for review', async () => {
  const draft = seed('comment')
  show()
  await screen.findByRole('button', { name: 'Editar texto' })
  click('Editar texto')
  input('Texto do rascunho', 'Adorei esse jardim!')
  click('Salvar texto')
  await expectAction(vi.mocked(actions.editDraftAction), draft, { content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/other-post', body: 'Adorei esse jardim!' } } })
  await screen.findByRole('button', { name: 'Enviar para revisão' })
  expect(screen.queryByRole('button', { name: 'Aprovar' })).toBeNull()
  click('Enviar para revisão')
  await expectAction(vi.mocked(actions.submitDraftAction), { ...draft, revision: 2 })
  await waitFor(() => expect(queue().getByText('Em revisão')).toBeVisible())
})

it.each(['failed', 'needs_check'] as const)('requeues a %s draft only after confirmation', async (status) => {
  const draft = seed('photo', status)
  draft.error = 'A conexão com o celular foi interrompida.'
  show()
  await screen.findByRole('button', { name: 'Recolocar na fila' })
  expect(screen.getAllByText(draft.error).length).toBeGreaterThan(0)
  click('Recolocar na fila')
  expect(actions.requeueDraftAction).not.toHaveBeenCalled()
  if (status === 'needs_check') {
    expect(screen.getByText(/Uma nova tentativa pode duplicar/)).toBeVisible()
    input('Observação para a criadora', 'Conferi o Instagram e não foi publicado.')
  }
  click('Confirmar nova tentativa')
  await expectAction(vi.mocked(actions.requeueDraftAction), draft, status === 'needs_check' ? { note: 'Conferi o Instagram e não foi publicado.' } : {})
  await waitFor(() => expect(queue().getByText('Na fila')).toBeVisible())
})

it('resolves needs_check with a permalink and shows it after refresh', async () => {
  const draft = seed('photo', 'needs_check')
  show()
  await screen.findByRole('button', { name: 'Confirmar como publicado' })
  click('Confirmar como publicado')
  input('Link da publicação', 'https://example.com/published')
  click('Confirmar publicação')
  await expectAction(vi.mocked(actions.resolveDraftPublishedAction), draft, { platformUrl: 'https://example.com/published' })
  await waitFor(() => expect(queue().getByText('Publicado')).toBeVisible())
  expect(screen.getByRole('link', { name: 'Ver publicação no Instagram' })).toHaveAttribute('href', 'https://example.com/published')
})

it.each(['comment', 'reply'] as const)('copies a manual %s and marks it posted after confirmation', async (kind) => {
  const draft = seed(kind, 'ready_for_owner')
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  show()
  await screen.findByRole('button', { name: 'Copiar texto' })
  click('Copiar texto')
  expect(await screen.findByText('Texto copiado.')).toBeVisible()
  expect(writeText).toHaveBeenCalledWith(draft.finalText)
  expect(actions.markDraftPostedAction).not.toHaveBeenCalled()
  click('Marcar como postado')
  click('Confirmar postagem manual')
  await expectAction(vi.mocked(actions.markDraftPostedAction), draft)
  await waitFor(() => expect(queue().getByText('Postado pelo dono')).toBeVisible())
})

it('reloads on a revision conflict and keeps the explanation visible', async () => {
  const draft = seed()
  vi.mocked(actions.approveDraftAction).mockImplementationOnce(async () => {
    update(draft.id, { revision: 2, finalText: 'Texto alterado por outra pessoa.' })
    return draftFailure('conflict', 'O rascunho mudou. Atualize a tela e tente novamente.')
  })
  show()
  await screen.findByRole('button', { name: 'Aprovar' })
  click('Aprovar')
  click('Confirmar aprovação')
  expect(await screen.findByText(/O rascunho mudou enquanto você revisava/)).toHaveAttribute('role', 'alert')
  await waitFor(() => expect(queue().getByText('Texto alterado por outra pessoa.')).toBeVisible())
  expect(screen.getByText(/Criado por Vee · Revisão 2/)).toBeVisible()
})

it('withdraws approval and disables withdrawal and rejection while publishing', async () => {
  const queued = seed('photo', 'queued')
  const publishing = seed('reel', 'publishing')
  show()
  await screen.findByRole('list', { name: 'Rascunhos' })
  select('Foto', queued.id)
  click('Retirar aprovação')
  await expectAction(vi.mocked(actions.withdrawDraftApprovalAction), queued)
  await waitFor(() => expect(queue().getByText('Em revisão')).toBeVisible())
  select('Reel', publishing.id)
  expect(screen.getByRole('button', { name: 'Retirar aprovação' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Rejeitar' })).toBeDisabled()
})

it('shows the event history and preserves an unknown agent label', async () => {
  const draft = seed()
  draft.createdBy = 'agent:example-agent'
  show()
  await screen.findByText(/Criado por agent:example-agent/)
  fireEvent.click(screen.getByText('Histórico de alterações'))
  expect(screen.getByText('Enviado para revisão')).toBeVisible()
  expect(screen.getByText('Pronto para revisão.')).toBeVisible()
})

it('creates a manual comment for the selected persona and account without approving', async () => {
  show()
  await screen.findByRole('button', { name: 'Novo rascunho' })
  click('Novo rascunho')
  input('Persona do rascunho', '2')
  input('Formato do rascunho', 'comment')
  input('URL do post de outra conta', 'https://example.com/garden')
  input('Texto do comentário', 'Que jardim bonito!')
  click('Criar rascunho')
  await waitFor(() => expect(actions.createDraftAction).toHaveBeenCalledWith({
    personaId: 2, accountId: 2, idempotencyKey: expect.any(String),
    content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/garden', body: 'Que jardim bonito!' } },
  }))
  await screen.findByRole('button', { name: 'Enviar para revisão' })
  expect(screen.getByText(/Criado por Dono/)).toBeVisible()
  expect(actions.approveDraftAction).not.toHaveBeenCalled()
  expect(actions.submitDraftAction).not.toHaveBeenCalled()
})

it('uploads and reorders carousel items before creating the owner draft', async () => {
  show()
  await screen.findByRole('button', { name: 'Novo rascunho' })
  click('Novo rascunho')
  input('Formato do rascunho', 'carousel')
  input('Legenda do rascunho', 'Duas ideias para o jardim.')
  const first = new File(['image-one'], 'first.png', { type: 'image/png' })
  const second = new File(['image-two'], 'second.png', { type: 'image/png' })
  fireEvent.change(screen.getByLabelText('Mídia do rascunho'), { target: { files: [first, second] } })
  await screen.findByRole('img', { name: 'Mídia 2' })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Criar rascunho' })).not.toBeDisabled())
  click('Mover item 2 para cima')
  click('Criar rascunho')
  await waitFor(() => expect(actions.createDraftAction).toHaveBeenCalledWith(expect.objectContaining({
    personaId: 1, accountId: 1,
    content: { kind: 'carousel', payload: { caption: 'Duas ideias para o jardim.', media: [
      { id: 'drafts/1/second.png', type: 'image' }, { id: 'drafts/1/first.png', type: 'image' },
    ] } },
  })))
  expect(actions.saveOwnerDraftMediaAction).toHaveBeenNthCalledWith(1, { personaId: 1, file: first })
  expect(actions.saveOwnerDraftMediaAction).toHaveBeenNthCalledWith(2, { personaId: 1, file: second })
  await screen.findByRole('region', { name: 'Prévia de Carrossel' })
  expect(screen.getByRole('img', { name: 'Carrossel, item 1' })).toHaveAttribute('src', '/media/drafts/1/second.png')
})

it('requires a Reel video and shows an upload failure without creating the draft', async () => {
  show()
  await screen.findByRole('button', { name: 'Novo rascunho' })
  click('Novo rascunho')
  input('Formato do rascunho', 'reel')
  click('Criar rascunho')
  expect(await screen.findByText('Um Reel precisa de exatamente um vídeo.')).toBeVisible()
  expect(actions.createDraftAction).not.toHaveBeenCalled()
  vi.mocked(actions.saveOwnerDraftMediaAction).mockResolvedValueOnce(draftFailure('validation', 'Envie um vídeo MP4 ou MOV com assinatura válida.'))
  fireEvent.change(screen.getByLabelText('Mídia do rascunho'), { target: { files: [new File(['bad'], 'video.mp4', { type: 'video/mp4' })] } })
  expect(await screen.findByText('Envie um vídeo MP4 ou MOV com assinatura válida.')).toBeVisible()
  expect(actions.createDraftAction).not.toHaveBeenCalled()
})

it('shows that live publication is off and enables a queued dry run', async () => {
  seed('photo', 'queued')
  show()
  expect(await screen.findByRole('note')).toHaveTextContent('Publicação ao vivo desligada. Itens aprovados ficam na fila')
  expect(queue().getByText('Não publica enquanto estiver desligada')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Ensaio até antes de Compartilhar' })).toBeEnabled()
})

it('flags only the queued draft the publisher skips for a missing Android', async () => {
  data.livePublishing = true
  const skipped = seed('photo', 'queued')
  seed('reel', 'queued')
  data.missingDevice = [skipped.id]
  show()
  await screen.findByRole('list', { name: 'Rascunhos' })
  expect(queue().getAllByText('Não publica sem o Android da conta')).toHaveLength(1)
  expect(within(screen.getByRole('button', { name: `Revisar Foto #${skipped.id} de Ana` })).getByText('Não publica sem o Android da conta')).toBeVisible()
})

it.each(['comment', 'reply'] as const)('approves a manual %s without scheduling or phone controls', async (kind) => {
  const draft = seed(kind)
  show()
  await screen.findByRole('button', { name: 'Aprovar' })
  expect(screen.queryByRole('button', { name: 'Ensaio até antes de Compartilhar' })).toBeNull()
  click('Aprovar')
  expect(screen.queryByLabelText('Agendar para (opcional)')).toBeNull()
  expect(screen.getByText(/O celular não publica comentários nem respostas/)).toBeVisible()
  click('Confirmar aprovação')
  await expectAction(vi.mocked(actions.approveDraftAction), draft, { scheduledAt: null })
  await screen.findByRole('button', { name: 'Copiar texto' })
  expect(queue().getByText('Postar manualmente')).toBeVisible()
  expect(queue().getByText('Postagem manual')).toBeVisible()
})

it('retains generated text as modelText when the owner edits it before creating', async () => {
  show()
  await screen.findByRole('button', { name: 'Novo rascunho' })
  click('Novo rascunho')
  input('Formato do rascunho', 'comment')
  input('Contexto', 'Um jardim perto da janela.')
  input('URL do post de outra conta', 'https://example.com/garden')
  click('Gerar texto')
  await screen.findByText('Saída do modelo')
  expect(screen.getByLabelText('Texto do comentário')).toHaveValue('Texto original do modelo.')
  input('Texto do comentário', 'Texto revisado pelo dono.')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Criar rascunho' })).not.toBeDisabled())
  click('Criar rascunho')
  await waitFor(() => expect(actions.createDraftAction).toHaveBeenCalledWith(expect.objectContaining({
    personaId: 1, modelText: 'Texto original do modelo.',
    content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/garden', body: 'Texto revisado pelo dono.' } },
  })))
  expect(actions.generateDraftAction).toHaveBeenCalledWith({ personaId: 1, request: { kind: 'comment', context: { postCaption: 'Um jardim perto da janela.', visibleComments: [] } } })
})

it('uses the quoted comment to generate a reply and shows model errors without a fallback', async () => {
  show()
  await screen.findByRole('button', { name: 'Novo rascunho' })
  click('Novo rascunho')
  input('Formato do rascunho', 'reply')
  input('Contexto', 'Nosso jardim em casa.')
  input('Comentário recebido', 'Como cuidar do manjericão?')
  vi.mocked(actions.generateDraftAction).mockResolvedValueOnce({ ok: false, error: 'O modelo local não respondeu.' })
  click('Gerar texto')
  expect(await screen.findByText('O modelo local não respondeu.')).toBeVisible()
  expect(screen.getByLabelText('Texto da resposta')).toHaveValue('')
  expect(actions.generateDraftAction).toHaveBeenCalledWith({ personaId: 1, request: { kind: 'reply', context: { ourPost: 'Nosso jardim em casa.', comment: 'Como cuidar do manjericão?' } } })
  expect(screen.queryByText('Saída do modelo')).toBeNull()
  expect(actions.createDraftAction).not.toHaveBeenCalled()
})

it('runs a queued dry run and reloads its screenshot, caption and AI label evidence', async () => {
  const draft = seed('photo', 'queued')
  const receipt = {
    id: 1, draftId: draft.id, revision: draft.revision, createdAt: 1700000001,
    captionReadback: 'Café 🌈\nSegunda linha.', aiLabel: { offered: true, checked: true },
    stopScreen: 'post-caption', screenshot: 'drafts/1/receipt.png', stopReason: null,
    cleanup: { discarded: true, mediaDeleted: true, closed: true },
  }
  vi.mocked(actions.dryRunDraftAction).mockImplementation(async () => { data.dryRuns = [receipt]; return success(receipt) })
  show()
  await screen.findByRole('button', { name: 'Ensaio até antes de Compartilhar' })
  click('Ensaio até antes de Compartilhar')
  await expectAction(vi.mocked(actions.dryRunDraftAction), draft)
  expect(await screen.findByAltText('Tela do ensaio antes de Compartilhar')).toHaveAttribute('src', '/media/drafts/1/receipt.png')
  expect(screen.getByText('Rótulo de IA: ativado e conferido')).toBeVisible()
  expect(screen.getByText(/Legenda lida: Café/)).toHaveTextContent('Segunda linha.')
  expect(queue().getByText('Na fila')).toBeVisible()
})

it('shows a stopped dry run and leaves drafts without approval disabled', async () => {
  const draft = seed()
  data.dryRuns = [{
    id: 1, draftId: draft.id, revision: draft.revision, createdAt: 1700000001,
    captionReadback: null, aiLabel: null, stopScreen: null, screenshot: null,
    stopReason: 'A tela mudou antes de Compartilhar.', cleanup: { discarded: false, mediaDeleted: true, closed: true },
  }]
  show()
  expect(await screen.findByRole('button', { name: 'Ensaio até antes de Compartilhar' })).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByText('A tela mudou antes de Compartilhar.')).toBeVisible()
  expect(screen.getByText(/A limpeza não foi confirmada/)).toBeVisible()
})

it('captures the selected public post and starts a linked manual comment draft', async () => {
  const capture = { id: 7, personaId: 1, accountId: 1, url: 'https://www.instagram.com/p/SYNTHETIC/',
    caption: 'Legenda pública sintética.', comments: ['nina.test commented: Gostei.'], screenshot: 'drafts/1/capture.png', capturedAt: 1700000001 }
  vi.mocked(actions.capturePostAction).mockImplementation(async () => { data.captures = [capture]; return success(capture) })
  show()
  await screen.findByRole('button', { name: 'Revisar post' })
  click('Revisar post')
  input('URL do post a revisar', capture.url)
  click('Capturar post')
  await waitFor(() => expect(actions.capturePostAction).toHaveBeenCalledWith({ personaId: 1, accountId: 1, url: capture.url }))
  const summary = await screen.findByText('Ana · Captura #7')
  fireEvent.click(summary)
  expect(screen.getByAltText('Captura do post #7')).toHaveAttribute('src', '/media/drafts/1/capture.png')
  expect(screen.getByText('nina.test commented: Gostei.')).toBeVisible()
  click('Preparar comentário')
  input('Texto do comentário', 'Comentário para copiar.')
  click('Criar comentário para revisão')
  await waitFor(() => expect(actions.createDraftAction).toHaveBeenCalledWith(expect.objectContaining({
    personaId: 1, accountId: 1,
    content: { kind: 'comment', payload: { targetPostUrl: capture.url, captureId: 7, body: 'Comentário para copiar.' } },
  })))
  expect(await screen.findByText('Comentário para copiar.', { selector: 'p.line-clamp-2' })).toBeVisible()
})
