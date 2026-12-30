import { describe, expect, it } from 'vitest'
import { editPersonaSchema, newPersonaSchema, newPhotosSchema } from '@/schemas/persona'

const photo = (bytes: number): File => new File([new Uint8Array(bytes)], 'rosto.jpg', { type: 'image/jpeg' })
const persona = { name: 'Bia', handle: '', photos: [], about: '' }
const firstIssue = (input: unknown): { path: string; message: string } | undefined => {
  const issue = newPersonaSchema.safeParse(input).error?.issues[0]
  return issue && { path: issue.path.join('.'), message: issue.message }
}

describe('newPersonaSchema', () => {
  it('aceita só o nome, sem espaços nas pontas', () => {
    expect(newPersonaSchema.parse({ ...persona, name: '  Bia ' })).toEqual({ name: 'Bia', handle: null, photos: [], about: '' })
  })
  it('trata a conta em branco como nenhuma e confere a preenchida', () => {
    expect(newPersonaSchema.parse({ ...persona, handle: '   ' }).handle).toBeNull()
    expect(newPersonaSchema.parse({ ...persona, handle: ' @Bia.Mae ' }).handle).toBe('bia.mae')
    expect(firstIssue({ ...persona, handle: 'bia mãe' })).toEqual({
      path: 'handle', message: 'Use o @ da conta ou o link do perfil, como @nomedaconta.',
    })
  })
  it('aponta o campo do nome vazio ou comprido', () => {
    expect(firstIssue({ ...persona, name: '   ' })).toEqual({ path: 'name', message: 'Escreva o nome da persona.' })
    expect(firstIssue({ ...persona, name: 'a'.repeat(81) })).toEqual({ path: 'name', message: 'Use um nome de até 80 letras.' })
    expect(firstIssue({ ...persona, about: 'a'.repeat(5001) })?.path).toBe('about')
  })
})

describe('fotos', () => {
  it('soma o tamanho de todas e aceita até o limite', () => {
    expect(newPhotosSchema.safeParse({ personaId: 1, photos: [photo(20_000_000), photo(20_000_000)] }).success).toBe(true)
    const parsed = newPhotosSchema.safeParse({ personaId: 1, photos: [photo(20_000_000), photo(20_000_001)] })
    expect(parsed.error?.issues).toMatchObject([{ path: ['photos'], message: 'Envie até 40 MB de fotos por vez.' }])
  })
  it('recusa o que não é arquivo', () => {
    expect(newPhotosSchema.safeParse({ personaId: 1, photos: ['rosto.jpg'] }).success).toBe(false)
  })
})

describe('editPersonaSchema', () => {
  it('só conhece persona ativa ou pausada', () => {
    const edit = { id: 1, name: 'Bia', about: '', status: 'paused' }
    expect(editPersonaSchema.parse(edit)).toEqual(edit)
    expect(editPersonaSchema.safeParse({ ...edit, status: 'excluída' }).success).toBe(false)
  })
})
