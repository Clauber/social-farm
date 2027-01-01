// @vitest-environment jsdom
import '@/test/dom'
import { mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadScreen } from '@/lib/load-screen'
import { EditorialPage } from '@/pages/editorial'
import type { EditorialScreen } from '@/server/screens'
import { renderAt } from '@/test/render-at'

const dir = mkdtempSync(path.join(process.cwd(), 'node_modules', 'editorial-page-test-'))
const referenceUrl = 'https://example.com/basil'
const caption = 'Do you grow basil?\nComment below. #Herbs @garden'
const png = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=', 'base64',
))
vi.stubEnv('UGC_DATA_DIR', dir)
const { connectPanelServer } = await import('@/test/panel-server')
const { getDb } = await import('@/server/db')
const { deleteEditorialBookmarkAction } = await import('@/server/actions')
const { insertEditorialBookmark, listEditorialBookmarks } = await import('@/server/store')

const show = () => renderAt(<EditorialPage />, '/editorial', ({ request }) => loadScreen<EditorialScreen>('/editorial', request.signal))
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const input = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const seed = (source: string, text = '') => insertEditorialBookmark({ referenceUrl: source, caption: text, imageNotes: '', imageFile: null })

beforeEach(connectPanelServer)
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
  expect(await screen.findByText(/No saved references yet/)).toBeVisible()
  expect(screen.getByText('Stored as text only. Never fetched or embedded.')).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Editable draft' })).toBeNull()

  input('Reference URL', referenceUrl)
  input('Caption', caption)
  input('Image notes (optional)', 'Basil in a green pot')
  const image = new File([png], 'basil.png', { type: 'image/png' })
  Object.defineProperty(image, 'arrayBuffer', { value: async () => png.buffer })
  fireEvent.change(screen.getByLabelText('Image upload'), { target: { files: [image] } })
  expect(await screen.findByRole('img', { name: 'Upload preview' })).toHaveAttribute('src', 'blob:previa')
  click('Save reference')

  const thumbnail = await screen.findByRole('img', { name: 'Reference thumbnail' })
  expect(thumbnail).toHaveAttribute('src', expect.stringMatching(/^\/media\/editorial-.*\.png$/))
  expect(screen.getByText(referenceUrl)).toBeVisible()
  expect(screen.queryByRole('link', { name: referenceUrl })).toBeNull()
  expect(revoke).toHaveBeenCalledWith('blob:previa')
  expect(screen.getByLabelText('Reference URL')).toHaveValue('')
  click('Select')
  const source = within(screen.getByRole('region', { name: 'Source material' }))
  expect(source.getByText(referenceUrl)).toBeVisible()
  expect(source.getByText('Basil in a green pot')).toBeVisible()
  expect(source.getByRole('img')).toHaveAttribute('src', thumbnail.getAttribute('src'))
  click('Delete')
  click('Delete reference')
  expect(await screen.findByText(/No saved references yet/)).toBeVisible()
  expect(screen.getByText(/Select one saved reference from your library/)).toBeVisible()
})

it('analyzes one selected reference and makes one editable, copyable draft without altering the source', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  seed(referenceUrl, caption)
  show()
  await screen.findByText(referenceUrl)
  expect(screen.queryByRole('button', { name: 'Generate draft' })).toBeNull()
  expect(screen.getByText(/Select one saved reference from your library/)).toBeVisible()
  click('Select')
  expect(screen.getByRole('button', { name: 'Selected' })).toHaveAttribute('aria-pressed', 'true')
  click('Analyze')
  expect(await screen.findByText('Comment below')).toBeVisible()
  expect(screen.getByText('Read-only — source record unchanged')).toBeVisible()
  expect(screen.getByText('Opening hook')).toBeVisible()
  expect(screen.getAllByText('Caption').length).toBeGreaterThan(1)

  input('Angle or focus (optional)', 'sill space')
  click('Generate draft')
  const editable = await screen.findByRole('textbox', { name: 'Editable draft' })
  expect((editable as HTMLTextAreaElement).value).toContain('sill space')
  expect(screen.getAllByRole('textbox', { name: 'Editable draft' })).toHaveLength(1)
  input('Editable draft', 'My basil draft')
  expect(screen.getByText('14 characters')).toBeVisible()
  click('Copy draft')
  expect(await screen.findByText('Copied')).toBeVisible()
  expect(writeText).toHaveBeenCalledWith('My basil draft')
  expect(screen.getByText('Copy and post manually in your social app')).toBeVisible()
  expect(within(screen.getByRole('region', { name: 'Source material' })).getByText('Do you grow basil? Comment below. #Herbs @garden')).toBeVisible()
  expect(screen.queryByRole('button', { name: /publish|send|schedule|warm.?up|auto.?reply|device|^post$/i })).toBeNull()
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
    fireEvent.click(within(row).getByRole('button', { name: 'Select' }))
  }
  await selectFor(referenceUrl)
  click('Generate draft')
  await screen.findByRole('textbox', { name: 'Editable draft' })
  await selectFor(emptyUrl)
  expect(screen.queryByRole('textbox', { name: 'Editable draft' })).toBeNull()
  click('Generate draft')
  expect(await screen.findByText('Add a caption or upload an image by hand before generating a draft.')).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Editable draft' })).toBeNull()
  click('Analyze')
  await waitFor(() => expect(screen.getByText('Add a caption or upload an image by hand before analyzing this reference.')).toBeVisible())
})
