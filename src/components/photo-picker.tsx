import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface PhotoPickerProps extends Omit<ComponentProps<'input'>, 'type' | 'onChange' | 'children'> {
  onPick: (files: File[]) => void
  children: ReactNode
}

/** O campo de arquivo cobre a área toda, transparente: assim o navegador aceita clique, teclado e arrastar. */
export const PhotoPicker = ({ onPick, className, children, ...props }: PhotoPickerProps): ReactNode => (
  <div className={cn(
    'relative flex size-full items-center justify-center gap-2 rounded-lg border border-dashed border-primary/30 bg-accent/40 text-sm font-semibold text-primary transition-colors duration-150',
    'hover:border-primary hover:bg-accent hover:text-accent-foreground has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-aria-invalid:border-destructive has-disabled:pointer-events-none has-disabled:opacity-50 [&_svg]:size-4',
    className,
  )}>
    {children}
    <input
      type="file"
      accept="image/*,.heic,.heif"
      multiple
      className="absolute inset-0 cursor-pointer opacity-0 file:cursor-pointer"
      onChange={({ currentTarget }) => {
        const files = [...(currentTarget.files ?? [])]
        // Sem limpar, escolher o mesmo arquivo outra vez não avisa.
        currentTarget.value = ''
        if (files.length > 0) onPick(files)
      }}
      {...props}
    />
  </div>
)
