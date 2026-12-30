/** Busca no servidor os dados de uma tela. A resposta com erro vai para as telas de `src/pages/error.tsx`. */
export const loadScreen = async <Screen>(path: string, signal: AbortSignal): Promise<Screen> => {
  const response = await fetch(`/api/telas${path}`, { signal })
  if (!response.ok) throw response
  return response.json()
}
