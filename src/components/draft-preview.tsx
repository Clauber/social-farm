import { ChevronLeftIcon, ChevronRightIcon, HeartIcon, MessageCircleIcon, SendIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { KIND_LABELS, draftMediaUrl } from '@/lib/draft-review'
import type { Draft } from '@/lib/drafts'

export const DraftPreview = ({ draft, handle }: { draft: Draft; handle: string }): ReactNode => {
  const [index, setIndex] = useState(0)
  if (draft.kind === 'comment' || draft.kind === 'reply') {
    const url = draft.kind === 'comment' ? draft.payload.targetPostUrl : draft.payload.ownPostUrl
    return (
      <section aria-label={`Prévia de ${KIND_LABELS[draft.kind]}`} className="rounded-xl border bg-background p-4">
        <a href={url} target="_blank" rel="noreferrer" className="text-sm text-primary underline wrap-anywhere">
          {draft.kind === 'comment' ? 'Post de outra conta' : 'Post da nossa conta'}
        </a>
        <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">{url}</p>
        {draft.kind === 'reply' && (
          <blockquote className="mt-4 border-l-2 pl-3">
            <p className="text-sm font-semibold">{draft.payload.commentAuthor}</p>
            <p className="whitespace-pre-wrap wrap-anywhere">{draft.payload.commentText}</p>
          </blockquote>
        )}
        <div className="mt-4 flex gap-3 border-l-2 border-primary/30 pl-3">
          <MessageCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0"><p className="text-sm font-semibold">{handle}</p><p className="whitespace-pre-wrap wrap-anywhere">{draft.finalText}</p></div>
        </div>
        {draft.kind === 'comment' && <p className="mt-4 text-xs text-muted-foreground">Após aprovar, copie o texto e poste manualmente no Instagram.</p>}
      </section>
    )
  }

  const media = draft.payload.media[index]
  const portrait = draft.kind === 'reel' || draft.kind === 'story'
  return (
    <section aria-label={`Prévia de ${KIND_LABELS[draft.kind]}`} className="mx-auto w-full max-w-[360px] overflow-hidden rounded-xl border bg-background">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3 text-sm">
        <span className="truncate font-semibold">{handle}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{KIND_LABELS[draft.kind]}</span>
      </div>
      <div className={`relative bg-muted ${portrait ? 'aspect-[9/16]' : 'aspect-[4/5]'}`}>
        {media?.type === 'video'
          ? <video key={media.id} src={draftMediaUrl(media.id)} muted controls playsInline preload="metadata" aria-label={`Vídeo do ${KIND_LABELS[draft.kind]}`} className="size-full object-contain" />
          : media && <img src={draftMediaUrl(media.id)} alt={`${KIND_LABELS[draft.kind]}, item ${index + 1}`} className="size-full object-cover" />}
        {draft.kind === 'carousel' && (
          <>
            <span className="absolute top-3 right-3 rounded-full bg-black/65 px-2 py-1 text-xs text-white">{index + 1} / {draft.payload.media.length}</span>
            <div className="pointer-events-none absolute inset-x-2 top-1/2 flex -translate-y-1/2 justify-between">
              <Button size="icon-sm" variant="secondary" className="pointer-events-auto rounded-full" disabled={index === 0} onClick={() => setIndex(index - 1)} aria-label="Item anterior"><ChevronLeftIcon /></Button>
              <Button size="icon-sm" variant="secondary" className="pointer-events-auto rounded-full" disabled={index === draft.payload.media.length - 1} onClick={() => setIndex(index + 1)} aria-label="Próximo item"><ChevronRightIcon /></Button>
            </div>
          </>
        )}
      </div>
      {draft.kind === 'carousel' && (
        <div className="flex justify-center gap-2 py-2" aria-label="Itens do carrossel">
          {draft.payload.media.map((item, position) => <button key={item.id + ':' + position} type="button" aria-label={`Ver item ${position + 1}`} aria-pressed={index === position} onClick={() => setIndex(position)} className="flex size-6 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring"><span className={`size-1.5 rounded-full ${index === position ? 'bg-primary' : 'bg-muted-foreground/30'}`} /></button>)}
        </div>
      )}
      <div className="space-y-3 border-t p-4">
        <div aria-hidden className="flex gap-3 text-muted-foreground"><HeartIcon className="size-5" /><MessageCircleIcon className="size-5" /><SendIcon className="size-5" /></div>
        <p className="whitespace-pre-wrap text-sm wrap-anywhere"><span className="font-semibold">{handle}</span>{' '}{draft.finalText || <span className="text-muted-foreground">Sem legenda</span>}</p>
      </div>
    </section>
  )
}
