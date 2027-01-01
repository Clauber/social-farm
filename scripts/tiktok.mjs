const edit = /^(?:editar(?: perfil)?|edit(?: profile)?)$/i
const privateTab = /^(?:privado|private)$/i
const menu = /^menu$/i
const counters = /^(?:[\d.,]+\s*(?:mil|mi|k|m)?,?\s*)?(?:seguindo|seguidores|curtidas|following|followers|likes),?$|,\s*(?:seguindo|seguidores|curtidas|following|followers|likes),?$|^(?:publicações|privado|favoritos|curtido|posts|private|favorites|liked)$/i

export const labels = {
  switchAccount: /^(?:mudar de conta|switch accounts?)$/i,
  addAccount: /^(?:adicionar conta|add account)$/i,
  like: /^(?:curtir vídeo|like video)(?=$|[\s\p{P}])/iu,
  liked: /^(?:vídeo curtido|liked video|unlike video)(?=$|[\s\p{P}])/iu,
  comments: /^(?:leia ou adicione comentários|read or add comments)(?=$|[\s\p{P}])/iu,
  commentField: /^(?:adicionar (?:um )?comentário|adicione um comentário|add (?:a )?comment)(?=$|[\s.…])/i,
  publishComment: /^(?:publicar comentário|enviar comentário|post comment|send comment)$/i,
  shortPublish: /^(?:post|send)$/i,
  search: /^(?:pesquisar|pesquisa|buscar|search)$/i,
}

const matches = (pattern, e) => pattern.test(e.label?.trim() ?? '')
export const isAccountPicker = (els) => els.some((e) => matches(labels.addAccount, e))

const forbidden = /^(?:curtir|seguir|publicar|enviar|compartilhar|adicionar aos favoritos|remover dos favoritos|editar perfil|editar$|sair da conta|salvar|criar|mensagens?|direct|caixa de entrada|like|unlike|follow|unfollow|save|unsave|share|add to favorites|remove from favorites|edit profile|edit$|log ?in|sign in|log out|sign out|post|send|create|messages?|inbox)\b/i
export const blocksTap = (e) => [labels.like, labels.liked, labels.addAccount, forbidden].some((pattern) => matches(pattern, e))

const uniqueButton = (els, matches) => {
  const buttons = els.filter((e) => e.role === 'button' && matches(e))
  return buttons.length === 1 && buttons[0].enabled !== false ? buttons[0] : undefined
}

export const likeButton = (els, author) => {
  if (!author.startsWith('@') || !els.some((e) => e.role === 'button' && e.label === author)) return
  if (els.some((e) => e.role === 'button' && matches(labels.liked, e))) return
  const button = uniqueButton(els, (e) => matches(labels.like, e))
  if (button && !button.selected) return button
}

export const commentsButton = (els) => uniqueButton(els, (e) => matches(labels.comments, e))

export const publishButton = (els, message) => {
  const fields = els.filter((e) => ['text_field', 'text_view', 'search_field'].includes(e.role))
  const hasDraft = fields.length === 1 && fields[0].role === 'text_field' && fields[0].value === message &&
    matches(labels.commentField, fields[0])
  return uniqueButton(els, (e) => matches(labels.publishComment, e) || (hasDraft && matches(labels.shortPublish, e)))
}

export const profile = (els, handle, android = false) => {
  const namesOnScreen = els.map((e) => e.label?.trim() ?? '')
  const button = (pattern) => els.some((e) => e.role === 'button' && matches(pattern, e))
  // No Android, Editar basta. No iPhone, confira também o Menu e a aba Privado.
  const own = button(labels.switchAccount) ||
    (button(edit) && (android || (button(menu) && namesOnScreen.some((name) => privateTab.test(name)))))
  const onProfile = own && !namesOnScreen.includes('feedcells') && !isAccountPicker(els)
  // Abaixo dos contadores pode haver outro @ na bio ou em uma publicação.
  const end = namesOnScreen.findIndex((label) => counters.test(label))
  const names = namesOnScreen.slice(0, end < 0 ? namesOnScreen.length : end).filter((label, i) =>
    ['text', 'button'].includes(els[i].role) && /^@[a-z0-9._]{2,24}$/i.test(label))
  const expected = '@' + handle
  const found = names.length === 1 ? names[0].toLowerCase() : undefined
  if (!onProfile) {
    const message = found === expected && !namesOnScreen.includes('feedcells')
      ? `Li ${expected}, mas a tela não confirmou o perfil. ${android ? 'Não encontrei o botão “Editar”.'
        : 'Não encontrei “Mudar de conta” nem os controles “Editar”, “Menu” e “Privado” juntos.'}`
      : `Abra o perfil de ${expected} no TikTok antes de iniciar.`
    return { onProfile, issue: { kind: 'profile_unconfirmed', message } }
  }
  if (!found) return { onProfile, issue: {
    kind: 'profile_unconfirmed', message: `Não identifiquei um único @ no cabeçalho do perfil. Confira ${expected}.`,
  } }
  if (found !== expected) return { onProfile, issue: {
    kind: 'profile_mismatch', message: `Encontrei ${found} no perfil do TikTok. A sessão é de ${expected}.`,
  } }
  return { onProfile }
}
