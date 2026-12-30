import { contentTypeByExtension, isMediaName, readMedia } from '@/server/media'

export const getMedia = async (name: string): Promise<Response> => {
  if (!isMediaName(name)) return new Response(null, { status: 404 })
  try {
    const file = await readMedia(name)
    return new Response(new Uint8Array(file), {
      headers: {
        'content-type': contentTypeByExtension[name.split('.').at(-1) ?? ''] ?? 'application/octet-stream',
        // Uma imagem nova sempre ganha outro nome.
        'cache-control': 'private, max-age=31536000, immutable',
      },
    })
  } catch (error) {
    console.warn(`Imagem ${name} não encontrada`, error)
    return new Response(null, { status: 404 })
  }
}
