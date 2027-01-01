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
const { insertEditorialBookmark, listEditorialBookmarks } = await import('@/server/store')

const show = () => renderAt(<EditorialPage />, '/editorial', ({ request }) => loadScreen<EditorialScreen>('/editorial', request.signal))
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const input = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
afterAll(() => {
  getDb().close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true })
})

it('saves a manually entered URL, caption, image and notes, then deletes the reference', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  show()
  expect(await screen.findByText(/Nenhuma referência salva ainda/)).toBeVisible()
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

it('analyzes one selected reference and makes one editable, copyable draft without altering the source', async () => {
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

  input('Foco ou ângulo (opcional)', 'espaço na janela')
  click('Gerar rascunho')
  const editable = await screen.findByRole('textbox', { name: 'Rascunho editável' })
  expect((editable as HTMLTextAreaElement).value).toContain('espaço na janela')
  expect(screen.getAllByRole('textbox', { name: 'Rascunho editável' })).toHaveLength(1)
  input('Rascunho editável', 'Meu rascunho')
  expect(screen.getByText('12 caracteres')).toBeVisible()
  click('Copiar rascunho')
  expect(await screen.findByText('Copiado')).toBeVisible()
  expect(writeText).toHaveBeenCalledWith('Meu rascunho')
  expect(screen.getByText('Copie e publique manualmente no app social')).toBeVisible()
  expect(within(screen.getByRole('region', { name: 'Material original' })).getByText('Você cultiva manjericão? Comente abaixo. #Herbs @garden')).toBeVisible()
  expectNoPublishingControls()
  expect(document.querySelector('iframe, embed, object')).toBeNull()
})

it('clears the prior draft on selection change and refuses to draft a URL-only reference', async () => {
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
  click('Gerar rascunho')
  await screen.findByRole('textbox', { name: 'Rascunho editável' })
  await selectFor(emptyUrl)
  expect(screen.queryByRole('textbox', { name: 'Rascunho editável' })).toBeNull()
  click('Gerar rascunho')
  expect(await screen.findByText('Adicione uma legenda ou envie uma imagem manualmente para gerar um rascunho.')).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Rascunho editável' })).toBeNull()
  click('Analisar material')
  await waitFor(() => expect(screen.getByText('Adicione uma legenda ou envie uma imagem manualmente para analisar esta referência.')).toBeVisible())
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
