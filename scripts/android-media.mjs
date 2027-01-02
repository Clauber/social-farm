import { randomUUID, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const mediaUri = /^content:\/\/media\/external\/(?:images|video)\/media\/\d+$/
const albumPattern = /^(?:SF-[0-9a-f]{12}|SocialFarm-[0-9a-f-]{36})$/
const mimeTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime' }
const queryRow = (output) => {
  const value = String(output)
  return { id: /\b_id=(\d+)/.exec(value)?.[1], size: Number(/\b_size=(\d+)/.exec(value)?.[1]), duration: Number(/\bduration=(\d+)/.exec(value)?.[1]) }
}

export const importMedia = async (adb, write, files, user = '10', onImport = () => {}) => {
  if (!Array.isArray(files) || !files.length || files.length > 10) throw Error('Informe entre uma e dez mídias.')
  const album = `SF-${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const items = []
  try {
    for (const [index, file] of files.entries()) {
      const ext = file.split('.').at(-1).toLowerCase()
      const mime = mimeTypes[ext]
      if (!mime) throw Error('Tipo de mídia não suportado.')
      const bytes = readFileSync(file)
      const collection = `content://media/external/${mime.startsWith('video/') ? 'video' : 'images'}/media`
      const name = `sf-${index + 1}.${ext}`
      const relative = `Pictures/${album}/`
      await adb('shell', 'content', 'insert', '--user', user, '--uri', collection,
        '--bind', `_display_name:s:${name}`, '--bind', `mime_type:s:${mime}`, '--bind', `relative_path:s:${relative}`,
        '--bind', `datetaken:l:${Date.now() + index * 1000}`)
      const where = `_display_name='${name}' AND relative_path='${relative}'`
      const row = queryRow(await adb('shell', 'content', 'query', '--user', user, '--uri', collection, '--where', `"${where}"`))
      if (!row.id) throw Error('A mídia importada não foi localizada.')
      const item = { uri: `${collection}/${row.id}`, user, album, name, path: `/storage/emulated/${user}/${relative}${name}`, type: mime.startsWith('video/') ? 'video' : 'image', sha256: createHash('sha256').update(bytes).digest('hex') }
      items.push(item)
      onImport(items)
      await write(['shell', 'content', 'write', '--user', user, '--uri', item.uri], bytes)
      await adb('shell', 'content', 'call', '--user', user, '--uri', 'content://media', '--method', 'scan_file', '--arg', item.path)
      const readback = await adb('exec-out', 'content', 'read', '--user', user, '--uri', item.uri)
      if (createHash('sha256').update(readback).digest('hex') !== item.sha256) throw Error('O conteúdo importado não confere.')
      const meta = queryRow(await adb('shell', 'content', 'query', '--user', user, '--uri', item.uri))
      if (meta.size !== bytes.length || (item.type === 'video' && !(meta.duration > 0))) throw Error('A mídia importada não tem tamanho ou duração válidos.')
      Object.assign(item, { bytes: meta.size, duration: meta.duration || null })
    }
    return { album, items }
  } catch (error) {
    await cleanupMedia(adb, items).catch(() => {})
    throw error
  }
}

export const cleanupMedia = async (adb, items) => {
  const receipts = []
  for (const item of items) {
    if (!mediaUri.test(item.uri) || item.user !== '10' || !albumPattern.test(item.album)
      || !/^sf-\d+\.(jpg|jpeg|png|webp|mp4|mov)$/.test(item.name)
      || item.path !== `/storage/emulated/10/Pictures/${item.album}/${item.name}`) throw Error('Manifesto de limpeza inválido.')
    await adb('shell', 'content', 'delete', '--user', item.user, '--uri', item.uri)
    await adb('shell', 'content', 'call', '--user', item.user, '--uri', 'content://media', '--method', 'scan_file', '--arg', item.path)
    const remaining = String(await adb('shell', 'content', 'query', '--user', item.user, '--uri', item.uri))
    if (!/No result found/.test(remaining)) throw Error('A remoção da mídia não foi confirmada.')
    receipts.push({ uri: item.uri, absent: true })
  }
  return receipts
}
