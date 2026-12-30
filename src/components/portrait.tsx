import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// Cores de fundo infinito de estúdio, para quem ainda não tem foto.
const backdrops = ['#e8794a', '#7fb2df', '#8c9a5b', '#dd8ea4', '#dcae44', '#a596d8']

interface PortraitProps {
  personaId: number
  name: string
  file: string | null
  className?: string
}

/** Ocupa todo o espaço de quem chama. A letra acompanha o tamanho, do avatar ao retrato. */
export const Portrait = ({ personaId, name, file, className }: PortraitProps): ReactNode =>
  file ? (
    <img src={`/media/${file}`} alt={name} className={cn('photo-edge size-full object-cover', className)} />
  ) : (
    <div
      role="img"
      aria-label={`${name}, sem foto`}
      style={{ backgroundColor: backdrops[personaId % backdrops.length] }}
      className={cn('photo-edge flex size-full items-center justify-center overflow-hidden [container-type:size]', className)}
    >
      <span aria-hidden className="text-[48cqmin] leading-none font-semibold text-black/75 uppercase">{name.trim().charAt(0)}</span>
    </div>
  )
