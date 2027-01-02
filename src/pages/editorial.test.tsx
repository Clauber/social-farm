// @vitest-environment jsdom
import '@/test/dom'
import { mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadScreen } from '@/lib/load-screen'
import { EditorialPage } from '@/pages/editorial'
import type { EditorialScreen } from '@/server/screens'
import { renderAt } from '@/test/render-at'

const dir = mkdtempSync(path.join(process.cwd(), 'node_modules', 'editorial-page-test-'))
const referenceUrl = 'https://example.com/basil'
const caption = 'Você cultiva manjericão?\nComente abaixo. #Herbs @garden'
const png = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=', 'base64',
))
vi.stubEnv('UGC_DATA_DIR', dir)
const { connectPanelServer } = await import('@/test/panel-server')
const { getDb } = await import('@/server/db')
const { deleteEditorialBookmarkAction, saveEditorialBookmarkAction } = await import('@/server/actions')
const { deletePersona, getCreatorWritingProfile, insertEditorialBookmark, insertPersona, listEditorialBookmarks, listPersonas, saveVoiceExample, listVoiceExamples } = await import('@/server/store')

const show = () => renderAt(<EditorialPage />, '/editorial', ({ request }) => loadScreen<EditorialScreen>('/editorial', request.signal))
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const input = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const chooseCreator = (id: number) => input('Criadora', String(id))
const draftReply = (draft: string) => Response.json({ message: { content: JSON.stringify({ draft }) } })
const seed = (source: string, text = '') => insertEditorialBookmark({ referenceUrl: source, caption: text, imageNotes: '', imageFile: null })

const expectNoPublishingControls = () => {
  expect(screen.queryByRole('button', { name: /publicar|enviar|agendar|aquecer|automatizar|automação|publish|send|schedule/i })).toBeNull()
}

beforeEach(() => {
  vi.stubEnv('EDITORIAL_VISION_URL', '')
  vi.stubEnv('EDITORIAL_VISION_MODEL', '')
  connectPanelServer()
})
afterEach(async () => {
  for (const { id } of listEditorialBookmarks()) await deleteEditorialBookmarkAction(id)
  for (const { id } of listPersonas()) deletePersona(id)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
afterAll(() => {
  getDb().close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true })
})

it('reloads English voice settings and isolates example CRUD and provenance when switching creators', async () => {
  const a = insertPersona('voice-a@example.com', '')
  const b = insertPersona('voice-b@example.com', '')
  saveVoiceExample([b], { personaId: b, kind: 'comment', text: 'B-only writing example' })
  show()
  await screen.findByLabelText('Criadora')
  chooseCreator(a)
  input('Idioma dos rascunhos', 'en')
  click('Salvar perfil')
  await screen.findByText('Perfil salvo.')
  expect(getCreatorWritingProfile(a)?.profile.language).toBe('en')
  input('Novo exemplo', 'A-only garden example')
  click('Adicionar exemplo')
  expect(await screen.findByText('Origem: Manual')).toBeVisible()
  expect(screen.getByLabelText('Texto do exemplo')).toHaveValue('A-only garden example')
  expect(screen.queryByDisplayValue('B-only writing example')).toBeNull()
  input('Texto do exemplo', 'A-only edited example')
  click('Salvar exemplo')
  await waitFor(() => expect(listVoiceExamples([a])[0]?.text).toBe('A-only edited example'))
  chooseCreator(b)
  expect(screen.getByLabelText('Texto do exemplo')).toHaveValue('B-only writing example')
  expect(screen.queryByDisplayValue('A-only edited example')).toBeNull()
  chooseCreator(a)
  expect(screen.getByLabelText('Idioma dos rascunhos')).toHaveValue('en')
  click('Excluir exemplo')
  await waitFor(() => expect(screen.queryByLabelText('Texto do exemplo')).toBeNull())
  expect(listVoiceExamples([b])[0]?.text).toBe('B-only writing example')
})

it('saves a manually entered URL, caption, image and notes, then deletes the reference', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  show()
  expect(await screen.findByText(/Nenhuma referência salva ainda/)).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Perfil de escrita da criadora' })).toBeVisible()
  expect(screen.getByText('Crie uma persona na Visão geral para configurar perfis de escrita e gerar rascunhos.')).toBeVisible()
  expect(screen.getByText('Salva apenas como texto. Nunca é buscada nem incorporada.')).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Rascunho editável' })).toBeNull()

  input('URL de referência', referenceUrl)
  input('Legenda', caption)
  input('Notas da imagem (opcional)', 'Manjericão em um vaso verde')
  const image = new File([png], 'basil.png', { type: 'image/png' })
  Object.defineProperty(image, 'arrayBuffer', { value: async () => png.buffer })
  fireEvent.change(screen.getByLabelText('Enviar imagem'), { target: { files: [image] } })
  expect(await screen.findByRole('img', { name: 'Prévia da imagem' })).toHaveAttribute('src', 'blob:previa')
  click('Salvar referência')

  const thumbnail = await screen.findByRole('img', { name: 'Miniatura da referência' })
  expect(thumbnail).toHaveAttribute('src', expect.stringMatching(/^\/media\/editorial-.*\.png$/))
  expect(screen.getByText(referenceUrl)).toBeVisible()
  expect(screen.queryByRole('link', { name: referenceUrl })).toBeNull()
  expect(revoke).toHaveBeenCalledWith('blob:previa')
  expect(screen.getByLabelText('URL de referência')).toHaveValue('')
  click('Selecionar')
  const source = within(screen.getByRole('region', { name: 'Material original' }))
  expect(source.getByText(referenceUrl)).toBeVisible()
  expect(source.getByText('Manjericão em um vaso verde')).toBeVisible()
  expect(source.getByRole('img')).toHaveAttribute('src', thumbnail.getAttribute('src'))
  click('Excluir')
  expect(screen.getByRole('alertdialog', { name: 'Excluir esta referência?' })).toBeVisible()
  expect(screen.getByText('Remove a referência salva e a imagem enviada.')).toBeVisible()
  click('Excluir referência')
  expect(await screen.findByText(/Nenhuma referência salva ainda/)).toBeVisible()
  expect(screen.getByText(/Selecione uma referência salva na biblioteca/)).toBeVisible()
})

it('analyzes a selected reference and shows one editable model draft for the selected creator', async () => {
  const creator = insertPersona('Ana', '')
  const before = getCreatorWritingProfile(creator)
  const model = mockModel().mockResolvedValueOnce(draftReply('Reserve espaço na janela para o manjericão.'))
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  seed(referenceUrl, caption)
  show()
  await screen.findByText(referenceUrl)
  expect(screen.queryByRole('button', { name: 'Gerar rascunho' })).toBeNull()
  expect(screen.getByText(/Selecione uma referência salva na biblioteca/)).toBeVisible()
  click('Selecionar')
  expect(screen.getByRole('button', { name: 'Selecionada' })).toHaveAttribute('aria-pressed', 'true')
  const visual = within(screen.getByRole('region', { name: 'Análise visual da imagem' }))
  expect(visual.getByText('Envie uma imagem manualmente nesta referência para usar a análise visual.')).toBeVisible()
  const analyzeImage = visual.getByRole('button', { name: 'Analisar imagem' })
  expect(analyzeImage).toHaveAttribute('aria-disabled', 'true')
  const panelFetch = vi.spyOn(globalThis, 'fetch')
  fireEvent.click(analyzeImage)
  expect(panelFetch).not.toHaveBeenCalled()
  click('Analisar material')
  expect(await screen.findByText('Comente abaixo')).toBeVisible()
  expect(screen.getByText('Somente leitura · Registro original inalterado')).toBeVisible()
  expect(screen.getByText('Gancho de abertura')).toBeVisible()
  expect(screen.getAllByText('Legenda').length).toBeGreaterThan(1)

  expect(screen.getByRole('button', { name: 'Gerar rascunho' })).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByText('Selecione uma criadora para gerar um rascunho.')).toBeVisible()
  expect(model).not.toHaveBeenCalled()
  chooseCreator(creator)
  expect(screen.getByText('Criadora selecionada: Ana')).toBeVisible()
  input('Foco ou ângulo (opcional)', 'espaço na janela')
  click('Gerar rascunho')
  const editable = await screen.findByRole('textbox', { name: 'Rascunho editável' })
  expect(editable).toHaveValue('Reserve espaço na janela para o manjericão.')
  expect(screen.getByText('Sugestão do modelo · qwen3.5:27b · Ana')).toBeVisible()
  expect(screen.getByText('Sugestão gerada pelo modelo local usando apenas o perfil desta criadora. Revise e edite antes de copiar.')).toBeVisible()
  expect(model).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('textbox', { name: 'Rascunho editável' })).toHaveLength(1)
  input('Rascunho editável', 'Meu rascunho')
  expect(screen.getByText('12 caracteres')).toBeVisible()
  click('Copiar rascunho')
  expect(await screen.findByText('Copiado')).toBeVisible()
  expect(writeText).toHaveBeenCalledWith('Meu rascunho')
  expect(getCreatorWritingProfile(creator)).toEqual(before)
  expect(screen.getByText('Copie e publique manualmente no app social')).toBeVisible()
  expect(within(screen.getByRole('region', { name: 'Material original' })).getByText('Você cultiva manjericão? Comente abaixo. #Herbs @garden')).toBeVisible()
  expectNoPublishingControls()
  expect(document.querySelector('iframe, embed, object')).toBeNull()
})

it('clears drafts across creator and reference selections, and refuses to draft a URL-only reference', async () => {
  const ana = insertPersona('Ana', '')
  const bia = insertPersona('Bia', '')
  const model = mockModel()
    .mockResolvedValueOnce(draftReply('Cuide do manjericão.'))
    .mockResolvedValueOnce(draftReply('Deixe o manjericão perto da janela.'))
  seed(referenceUrl, caption)
  const emptyUrl = 'https://example.com/empty'
  seed(emptyUrl)
  show()
  const selectFor = async (url: string) => {
    const row = (await screen.findByText(url)).closest('li')
    if (!row) throw new Error('Reference row missing')
    fireEvent.click(within(row).getByRole('button', { name: 'Selecionar' }))
  }
  await selectFor(referenceUrl)
  chooseCreator(ana)
  click('Gerar rascunho')
  await screen.findByText('Sugestão do modelo · qwen3.5:27b · Ana')
  chooseCreator(bia)
  expect(screen.queryByRole('textbox', { name: 'Rascunho editável' })).toBeNull()
  click('Gerar rascunho')
  await screen.findByText('Sugestão do modelo · qwen3.5:27b · Bia')
  await selectFor(emptyUrl)
  expect(screen.queryByRole('textbox', { name: 'Rascunho editável' })).toBeNull()
  click('Gerar rascunho')
  expect(await screen.findByText('Adicione uma legenda ou envie uma imagem manualmente para gerar um rascunho.')).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Rascunho editável' })).toBeNull()
  expect(model).toHaveBeenCalledTimes(2)
  click('Analisar material')
  await waitFor(() => expect(screen.getByText('Adicione uma legenda ou envie uma imagem manualmente para analisar esta referência.')).toBeVisible())
})

it('edits, saves, resets and deletes a creator profile without leaking drafts or unsaved fields', async () => {
  const ana = insertPersona('Ana', '')
  const bia = insertPersona('Bia', '')
  const model = mockModel()
  show()
  await screen.findByLabelText('Criadora')
  chooseCreator(ana)
  expect(screen.getByText('Sem perfil salvo (padrão neutro)')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Excluir perfil' })).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByText('Ao aprovar um rascunho, o texto final vira um exemplo apenas desta criadora.')).toBeVisible()
  expect(screen.getByLabelText('Tom de voz')).toHaveValue('neutro')

  input('Tom de voz', 'rascunho sem salvar')
  chooseCreator(bia)
  expect(screen.getByLabelText('Tom de voz')).toHaveValue('neutro')
  input('Tom de voz', 'formal')
  click('Salvar perfil')
  expect(await screen.findByText('Perfil salvo.')).toBeVisible()
  await screen.findByText('Perfil personalizado salvo')
  chooseCreator(ana)
  expect(screen.getByLabelText('Tom de voz')).toHaveValue('neutro')
  input('Capitalização', 'lowercase')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Usar "i" minúsculo' }))
  input('Pontuação', 'minimal')
  input('Tamanho das frases', 'short')
  input('Uso de emojis', 'sparingly')
  input('Tom de voz', 'informal')
  input('Vocabulário e gírias', 'bora')
  input('Exclusões explícitas', 'oferta, desconto')
  click('Salvar perfil')
  await screen.findByText('Perfil personalizado salvo')
  expect(getCreatorWritingProfile(ana)?.profile).toEqual({
    capitalization: 'lowercase', lowercaseI: true, punctuation: 'minimal', sentenceLength: 'short', emojiUse: 'sparingly',
    tone: 'informal', vocabulary: 'bora', examples: '', exclusions: 'oferta, desconto',
  })
  click('Restaurar padrão neutro')
  expect(await screen.findByText('Perfil restaurado para o padrão neutro.')).toBeVisible()
  expect(await screen.findByText('Padrão neutro salvo')).toBeVisible()
  expect(screen.getByRole('checkbox', { name: 'Usar "i" minúsculo' })).not.toBeChecked()
  expect(screen.getByLabelText('Exclusões explícitas')).toHaveValue('')
  click('Excluir perfil')
  expect(await screen.findByText('Perfil personalizado excluído.')).toBeVisible()
  expect(await screen.findByText('Sem perfil salvo (padrão neutro)')).toBeVisible()
  chooseCreator(bia)
  expect(screen.getByText('Perfil personalizado salvo')).toBeVisible()
  expect(screen.getByLabelText('Tom de voz')).toHaveValue('formal')
  expect(model).not.toHaveBeenCalled()
})

it('shows the local model error and removes a prior draft when generation fails', async () => {
  const creator = insertPersona('Ana', '')
  const model = mockModel()
    .mockResolvedValueOnce(draftReply('Cuide do manjericão.'))
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
  seed(referenceUrl, caption)
  show()
  await screen.findByText(referenceUrl)
  chooseCreator(creator)
  click('Selecionar')
  click('Gerar rascunho')
  await screen.findByRole('textbox', { name: 'Rascunho editável' })
  fireEvent.click(await screen.findByRole('button', { name: 'Gerar rascunho' }))
  expect(await screen.findByText('Rascunho por modelo indisponível no momento. O modelo local não respondeu.')).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Rascunho editável' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Copiar rascunho' })).toBeNull()
  expect(model).toHaveBeenCalledTimes(2)
  expectNoPublishingControls()
})

const imageNotes = 'Manjericão em um vaso verde'
const localEndpoint = 'http://127.0.0.1:11434/api/chat'

const seedImage = async (): Promise<void> => {
  const image = new File([png], 'basil.png', { type: 'image/png' })
  Object.defineProperty(image, 'arrayBuffer', { value: async () => png.buffer })
  expect(await saveEditorialBookmarkAction({ referenceUrl, caption, imageNotes, image })).toMatchObject({ ok: true })
}

const mockModel = () => {
  vi.stubEnv('EDITORIAL_VISION_URL', localEndpoint)
  const panelFetch = globalThis.fetch
  const model = vi.fn<() => Promise<Response>>()
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => path === localEndpoint ? model() : panelFetch(path, init))
  return model
}

it('runs visual analysis only on request and copies the edited description and ideas', async () => {
  await seedImage()
  const secondUrl = 'https://example.com/second'
  seed(secondUrl)
  const model = mockModel().mockResolvedValueOnce(Response.json({
    message: { content: JSON.stringify({ description: 'Um vaso verde.', ideas: ['Mostre o vaso.', 'Destaque a cor.', 'Aproxime a câmera.'] }) },
  }))
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  show()
  const row = (await screen.findByText(referenceUrl)).closest('li')!
  expect(model).not.toHaveBeenCalled()
  fireEvent.click(within(row).getByRole('button', { name: 'Selecionar' }))
  const visual = within(screen.getByRole('region', { name: 'Análise visual da imagem' }))
  expect(model).not.toHaveBeenCalled()
  expect(visual.queryByRole('textbox')).toBeNull()

  fireEvent.click(visual.getByRole('button', { name: 'Analisar imagem' }))
  expect(await visual.findByText('Saída do modelo · qwen3.5:27b')).toBeVisible()
  expect(model).toHaveBeenCalledTimes(1)
  expect(visual.getByText('Gerado pelo modelo local a partir dos pixels da imagem. Edite livremente antes de copiar.')).toBeVisible()
  expect(visual.getByRole('textbox', { name: 'Descrição visual (editável)' })).toHaveValue('Um vaso verde.')
  expect(visual.getByRole('textbox', { name: 'Ideias de conteúdo (editável)' })).toHaveValue('Mostre o vaso.\nDestaque a cor.\nAproxime a câmera.')

  input('Descrição visual (editável)', ' Vaso verde ao centro. ')
  input('Ideias de conteúdo (editável)', ' Mostre o centro. \n\n Compare as cores. ')
  click('Copiar ideias')
  expect(await visual.findByRole('status')).toHaveTextContent('Copiado')
  expect(writeText).toHaveBeenCalledExactlyOnceWith('Vaso verde ao centro.\n\nMostre o centro.\nCompare as cores.')
  expectNoPublishingControls()

  const secondRow = screen.getByText(secondUrl).closest('li')!
  fireEvent.click(within(secondRow).getByRole('button', { name: 'Selecionar' }))
  expect(screen.queryByRole('textbox', { name: 'Descrição visual (editável)' })).toBeNull()
  expect(model).toHaveBeenCalledTimes(1)
})

it('shows the unavailable error in the visual section without showing notes or metadata there', async () => {
  await seedImage()
  const model = mockModel().mockResolvedValueOnce(new Response(imageNotes, { status: 500 }))
  show()
  await screen.findByText(referenceUrl)
  click('Selecionar')
  await act(async () => click('Analisar material'))
  expect(await screen.findByText('Metadados da imagem')).toBeVisible()
  expect(within(screen.getByRole('region', { name: 'Material original' })).getByText(imageNotes)).toBeVisible()
  expect(model).not.toHaveBeenCalled()
  await act(async () => click('Analisar imagem'))

  const visual = within(screen.getByRole('region', { name: 'Análise visual da imagem' }))
  expect(await visual.findByText('Análise visual indisponível no momento. O modelo local não respondeu.')).toBeVisible()
  expect(model).toHaveBeenCalledTimes(1)
  expect(visual.queryByText(imageNotes)).toBeNull()
  expect(visual.queryByText(/metadados|resolução|saída do modelo/i)).toBeNull()
  expect(visual.queryByRole('textbox')).toBeNull()
  expect(visual.queryByRole('button', { name: 'Copiar ideias' })).toBeNull()
  expectNoPublishingControls()
})
