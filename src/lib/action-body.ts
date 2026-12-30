/** Marca, no JSON, o lugar de um arquivo que viaja à parte no mesmo envio. */
interface FileSlot {
  $arquivo: number
}

const isFileSlot = (value: unknown): value is FileSlot =>
  typeof value === 'object' && value !== null && '$arquivo' in value

/** JSON não leva arquivos, então as fotos vão ao lado dele num formulário. */
export const encodeArguments = (args: unknown[]): FormData => {
  const body = new FormData()
  const json = JSON.stringify(args, (_key, value: unknown) => {
    if (!(value instanceof File)) return value
    body.append('arquivos', value)
    return { $arquivo: body.getAll('arquivos').length - 1 } satisfies FileSlot
  })
  body.append('argumentos', json)
  return body
}

export const decodeArguments = (body: FormData): unknown[] => {
  const files = body.getAll('arquivos')
  const args: unknown = JSON.parse(String(body.get('argumentos')), (_key, value: unknown) =>
    isFileSlot(value) ? files[value.$arquivo] : value)
  if (!Array.isArray(args)) throw new Error('Os argumentos da ação precisam ser uma lista')
  return args
}
