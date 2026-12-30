// Executa uma fila do iPhone fora do painel, para ela continuar se o painel fechar ou reiniciar.
import './alias.mjs'

const { runBatch } = await import('../src/server/iphone-runner.ts')
await runBatch(process.argv[2])
