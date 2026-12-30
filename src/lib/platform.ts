// A ponte do iPhone também importa este mapa diretamente pelo Node.
export const platforms = {
  tiktok: { name: 'TikTok', bundle: 'com.zhiliaoapp.musically' },
  instagram: { name: 'Instagram', bundle: 'com.burbn.instagram' },
} as const

export type Platform = keyof typeof platforms
