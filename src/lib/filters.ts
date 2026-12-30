import type { PersonaOverview } from '@/server/overview'

export interface Option<Value extends string = string> {
  value: Value
  label: string
}

export const periodOptions: Option[] = [
  { value: '7', label: '7 dias' },
  { value: '30', label: '30 dias' },
  { value: '90', label: '90 dias' },
  { value: 'tudo', label: 'Tudo' },
]

export const personaSortOptions: Option[] = [
  { value: 'nome', label: 'Nome' },
  { value: 'views', label: 'Mais views' },
  { value: 'mediana', label: 'Mais views por vídeo' },
  { value: 'seguidores', label: 'Mais seguidores' },
  { value: 'parada', label: 'Há mais tempo sem postar' },
]

export const videoSortOptions: Option[] = [
  { value: 'recentes', label: 'Mais recentes' },
  { value: 'views', label: 'Mais views' },
  { value: 'engajamento', label: 'Maior engajamento' },
]

export const pickOption = (params: URLSearchParams, key: string, options: Option[], fallback: string): string => {
  const value = params.get(key)
  return options.find((option) => option.value === value)?.value ?? fallback
}

/** O período escolhido no endereço. A tela e o servidor precisam ler o mesmo. */
export const readPeriod = (params: URLSearchParams): string => pickOption(params, 'dias', periodOptions, '30')

export const toDays = (period: string): number | null => (period === 'tudo' ? null : Number(period))

const personaRank: Record<string, (overview: PersonaOverview) => number> = {
  views: ({ summary }) => summary.views,
  mediana: ({ summary }) => summary.medianViews ?? -1,
  seguidores: ({ followers }) => followers ?? -1,
  parada: ({ lastPostedAt }) => -(lastPostedAt ?? 0),
}

export const sortOverviews = (overviews: PersonaOverview[], sort: string): PersonaOverview[] => {
  const rank = personaRank[sort]
  if (!rank) return overviews
  return overviews.toSorted(
    (a, b) => a.persona.status.localeCompare(b.persona.status) || rank(b) - rank(a),
  )
}
