// A ponte e o adaptador do Android também importam este mapa diretamente pelo Node.
export const platforms = {
  tiktok: { name: 'TikTok', ios: 'com.zhiliaoapp.musically', android: 'com.zhiliaoapp.musically' },
  instagram: { name: 'Instagram', ios: 'com.burbn.instagram', android: 'com.instagram.android' },
} as const

export type Platform = keyof typeof platforms
