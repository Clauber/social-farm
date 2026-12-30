import { describe, expect, it } from 'vitest'
import { codexLogEntry } from '@/lib/codex-log'

const tool = (values: object): object => ({ type: 'item.completed', item: { type: 'mcp_tool_call', tool: 'tocar', arguments: { alvo: 'Perfil' }, status: 'completed', ...values } })

describe('log do Codex', () => {
  it('mostra o que o agente disse e só as notas do relatório final', () => {
    const say = (text: string): object => ({ type: 'item.completed', item: { type: 'agent_message', text } })
    expect(codexLogEntry(say('Vou abrir o perfil.'), 5)).toEqual({ at: 5, kind: 'message', text: 'Vou abrir o perfil.' })
    expect(codexLogEntry(say('{"handle":"bia","notes":"Tudo certo"}'), 5)?.text).toBe('Relatório: Tudo certo')
  })

  it('resume as ferramentas, sem guardar a imagem, e destaca as que falharam', () => {
    const image = { content: [{ type: 'image', data: 'x'.repeat(5000) }] }
    expect(codexLogEntry(tool({ tool: 'ver', arguments: {}, result: image }), 5)).toEqual({ at: 5, kind: 'tool', text: 'ver() → imagem' })
    const wrapped = { content: [{ type: 'text', text: JSON.stringify(image) }] }
    expect(codexLogEntry(tool({ tool: 'ver', arguments: {}, result: wrapped }), 5)?.text).toBe('ver() → imagem')
    const read = { conta: 'bia', rede: 'TikTok', segundosRestantes: 99, tela: [['button', '@nina', null, {}], ['image', null, null, {}], ['text', 'Mala pronta', null, {}]] }
    expect(codexLogEntry(tool({ tool: 'ler', arguments: {}, result: { content: [{ type: 'text', text: JSON.stringify(read) }] } }), 5)?.text).toBe('ler() → faltam 99 s · @nina | Mala pronta')
    const refused = { content: [{ type: 'text', text: '"Toque indisponível."' }] }
    expect(codexLogEntry(tool({ status: 'failed', result: refused }), 5)).toEqual({ at: 5, kind: 'error', text: 'tocar(Perfil) → Toque indisponível.' })
  })

  it('marca o perfil selecionado no Instagram sem exibir os valores dos outros campos', () => {
    const tela = [['button', 'Perfil do Instagram, bia', 'selecionado'], ['button', 'Perfil do Instagram, ana', null], ['text_field', 'Campo', 'rascunho']]
    const result = { content: [{ type: 'text', text: JSON.stringify({ tela }) }] }
    const entry = codexLogEntry(tool({ tool: 'ler', arguments: {}, result }), 5)
    expect(entry?.text).toBe('ler() → Perfil do Instagram, bia (selecionado) | Perfil do Instagram, ana | Campo')
  })

  it('explica o tempo nulo antes de confirmar o perfil', () => {
    const result = { content: [{ type: 'text', text: JSON.stringify({ segundosRestantes: null }) }] }
    expect(codexLogEntry(tool({ tool: 'tempo', arguments: {}, result }), 5)?.text).toBe('tempo() → cronômetro não iniciado')
  })

  it('registra a falha do turno, corta textos longos e ignora o resto', () => {
    expect(codexLogEntry({ type: 'turn.failed', error: { message: 'sem limite' } }, 5)).toEqual({ at: 5, kind: 'error', text: 'sem limite' })
    expect(codexLogEntry(tool({ result: { content: [{ type: 'text', text: 'a'.repeat(9000) }] } }), 5)?.text).toHaveLength(1501)
    expect(codexLogEntry({ type: 'turn.started' }, 5)).toBeNull()
    expect(codexLogEntry({ type: 'item.started', item: { type: 'agent_message', text: 'oi' } }, 5)).toBeNull()
  })
})
