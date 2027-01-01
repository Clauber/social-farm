// O assunto da janela pode mudar. Só o botão explícito de dispensa autoriza o toque.
const dismiss = /^(?:pular(?: esta etapa| por enquanto)?|agora não|mais tarde|talvez mais tarde|lembrar mais tarde|dispensar|não,? obrigad[ao]|skip(?: this step| for now)?|not now|later|maybe later|remind me later|dismiss|no,? thanks)$/i
const consent = /^(?:aceitar|concordar|concordo|permitir|ativar|autorizar|sincronizar|continuar|(?:ir para |abrir )?(?:os )?(?:ajustes|configurações)|accept|agree|i agree|allow|enable|authorize|sync|continue|(?:go to |open )?settings)(?:\s|$|,)/i
const label = (e) => e.label?.trim() ?? ''

export const isBackLabel = (text) => /^(?:fechar(?: comentários)?|voltar|close(?: comments)?|back)$/i.test(text)
const alert = /captcha|verificação de segurança|atividade suspeita|entrar no tiktok|conta suspensa|conta restrita|fazer login|security (?:verification|check|alert)|suspicious activity|account (?:is |has been |was )?(?:suspended|restricted)|confirm (?:it'?s you|your identity)/i
const login = /^(?:please )?(?:log ?in|sign in)(?:$| to (?:tiktok|instagram|continue)\b| with (?:facebook|google|apple|email|phone)\b)/i
// “Depois de muitas tentativas” é comum em legendas. Só a frase de bloqueio conta.
const attempts = /(?:^|[.!]\s*)(?:você fez |houve |foram feitas )?muitas tentativas(?=\s*(?:$|[.!,:]|tente\b|recentes\b|de (?:login|entrar|acesso|verificação|código|senha)))|(?:^|[.!]\s*)(?:too many (?:recent |login |sign-in |verification )?attempts|(?:please )?try again later)(?=\s*(?:$|[.!,:]|please\b))/i

export const isAlert = (e) => alert.test(label(e)) || login.test(label(e)) || attempts.test(label(e))
// Legenda, som e comentário são texto de outras pessoas. O @ da própria conta pode aparecer num aviso real.
export const isContent = (e, handle) => {
  const text = label(e).toLowerCase().replaceAll('@' + handle, '')
  return /[#@]|^(?:som|sound|original sound)(?=$|[\s,.:!-])/.test(text) || /\b(?:disse|said)\b.*\b(?:comentou|commented)\b/s.test(text)
}

export const requiresConsent = (e) => consent.test(label(e))
export const isDismissal = (e) => dismiss.test(label(e))

// Guarde a tela só na memória da ponte. Trocar o rótulo por coordenadas não é outra estratégia.
export const screenKey = (els) => JSON.stringify(els.map(label).filter(Boolean))

export const dismissalOptions = (els, tried) => {
  if (els.some((e) => ['text_field', 'text_view'].includes(e.role) && e.value && e.value !== e.label)) return []
  const buttons = els.filter((e) => e.role === 'button' && isDismissal(e))
  if (!buttons.length) return []
  const key = screenKey(els)
  return buttons.filter((e) => e.enabled !== false &&
    buttons.filter((other) => label(other).toLowerCase() === label(e).toLowerCase()).length === 1 &&
    tried.get(e.label) !== key)
}
