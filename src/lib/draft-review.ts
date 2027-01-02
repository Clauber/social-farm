import type { Draft, DraftEvent, DraftKind, DraftStatus } from '@/lib/drafts'

export const KIND_LABELS: Record<DraftKind, string> = {
  photo: 'Foto', carousel: 'Carrossel', reel: 'Reel', story: 'Story', comment: 'Comentário', reply: 'Resposta',
}

export const REVIEW_STATUSES: Record<DraftStatus, { label: string; priority: number; attention?: boolean }> = {
  in_review: { label: 'Em revisão', priority: 0, attention: true },
  needs_check: { label: 'Conferir no Instagram', priority: 1, attention: true },
  failed: { label: 'Falhou', priority: 2, attention: true },
  queued: { label: 'Na fila', priority: 3 },
  publishing: { label: 'Publicando', priority: 3 },
  ready_for_owner: { label: 'Postar manualmente', priority: 4 },
  draft: { label: 'Rascunho', priority: 5 },
  published: { label: 'Publicado', priority: 6 },
  posted_by_owner: { label: 'Postado pelo dono', priority: 6 },
  rejected: { label: 'Rejeitado', priority: 6 },
}

export const EVENT_LABELS: Record<DraftEvent | 'dry_run', string> = {
  dry_run: 'Ensaio no celular',
  create: 'Criado', edit: 'Editado', submit: 'Enviado para revisão', withdraw: 'Retirado da revisão',
  approve: 'Aprovado', reject: 'Rejeitado', request_changes: 'Alterações solicitadas', withdraw_approval: 'Aprovação retirada',
  claim: 'Publicação iniciada', share: 'Compartilhamento iniciado', published: 'Publicado', fail: 'Falhou',
  needs_check: 'Conferência necessária', requeue: 'Recolocado na fila', resolve_published: 'Publicação confirmada',
  mark_posted: 'Marcado como postado',
}

const ACTOR_LABELS: Record<string, string> = {
  owner: 'Dono', system: 'Sistema', 'agent:0d9167f5-3e39-46fd-8da3-bd1c8c455ff8': 'Vee',
}
export const reviewActor = (actor: string): string => ACTOR_LABELS[actor] ?? actor

export const draftMediaUrl = (id: string): string => '/media/drafts/' + id.replace(/^drafts\//, '').split('/').map(encodeURIComponent).join('/')

export const isManualDraft = ({ kind }: Pick<Draft, 'kind'>): boolean => kind === 'comment' || kind === 'reply'

export const orderReviewQueue = (drafts: Draft[]): Draft[] => drafts.toSorted((a, b) =>
  REVIEW_STATUSES[a.status].priority - REVIEW_STATUSES[b.status].priority || b.updatedAt - a.updatedAt || b.id - a.id)

export const reviewDate = (seconds: number): string => new Date(seconds * 1000).toLocaleString('pt-BR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
})
