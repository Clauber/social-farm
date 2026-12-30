// O Node lê os arquivos .ts direto; só o atalho `@/` precisa de ajuda.
import { registerHooks } from 'node:module'

const source = new URL('../src/', import.meta.url)
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith('@/') ? new URL(`${specifier.slice(2)}.ts`, source).href : specifier, context),
})
