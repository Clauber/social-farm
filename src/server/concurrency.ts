export const mapWithLimit = async <Input, Output>(
  items: Input[],
  limit: number,
  work: (item: Input) => Promise<Output>,
): Promise<Output[]> => {
  const results: Output[] = new Array(items.length)
  const queue = items.entries()
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) results[index] = await work(item)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
