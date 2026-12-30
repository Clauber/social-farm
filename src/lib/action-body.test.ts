import { describe, expect, it } from 'vitest'
import { decodeArguments, encodeArguments } from '@/lib/action-body'

describe('argumentos de uma ação', () => {
  it('devolve cada arquivo ao lugar de onde saiu', async () => {
    const [frente, lado] = [new File(['a'], 'frente.png'), new File(['b'], 'lado.png')]
    const sent = await new Response(encodeArguments([{ name: 'Bia', photos: [frente, lado] }, 7, null])).formData()
    const [input, id, empty] = decodeArguments(sent) as [{ name: string; photos: File[] }, number, null]
    expect([input.name, id, empty]).toEqual(['Bia', 7, null])
    expect(input.photos.map(({ name }) => name)).toEqual(['frente.png', 'lado.png'])
    expect(await Promise.all(input.photos.map((photo) => photo.text()))).toEqual(['a', 'b'])
  })

  it('recusa um envio que não seja uma lista', () => {
    const body = new FormData()
    body.append('argumentos', '{"id":1}')
    expect(() => decodeArguments(body)).toThrow('uma lista')
    expect(() => decodeArguments(new FormData())).toThrow()
  })
})
