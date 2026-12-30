import { describe, expect, it } from 'vitest'
import {
  type VideoStats, axisTicks, chartCeiling, engagementOf, followerGrowth, median, periodStart, postedSince, postingDays, summarize, timesMedian,
} from '@/lib/metrics'

const now = new Date(2026, 11, 28, 15, 0)
const at = (month: number, day: number, hour = 12): number => new Date(2026, month - 1, day, hour).getTime() / 1000
const video = (overrides: Partial<VideoStats> = {}): VideoStats => ({
  postedAt: at(12, 28), views: 100, likes: 0, comments: 0, shares: 0, saves: 0, ...overrides,
})

describe('median', () => {
  it('é nula sem valores', () => expect(median([])).toBeNull())
  it('pega o meio com quantidade ímpar', () => expect(median([900, 10, 50])).toBe(50))
  it('tira a média dos dois do meio com quantidade par', () => expect(median([10, 20, 40, 1000])).toBe(30))
})

describe('chartCeiling', () => {
  it('limita a escala quando um vídeo viraliza', () => expect(chartCeiling([100, 100, 100, 90_000])).toBe(600))
  it('usa o maior valor sem viral, com mediana zero ou sem vídeos', () => {
    expect(chartCeiling([100, 200, 300])).toBe(300)
    expect(chartCeiling([0, 0, 50])).toBe(50)
    expect(chartCeiling([])).toBe(1)
  })
})

describe('axisTicks', () => {
  it('usa números redondos até o topo', () => {
    expect(axisTicks(25_152)).toEqual([0, 5000, 10_000, 15_000, 20_000, 25_000])
    expect(axisTicks(600)).toEqual([0, 100, 200, 300, 400, 500, 600])
    expect(axisTicks(1000)).toEqual([0, 250, 500, 750, 1000])
  })
  it('não repete nem quebra marcas com poucas views', () => {
    expect(axisTicks(1)).toEqual([0, 1])
    expect(axisTicks(3)).toEqual([0, 1, 2, 3])
  })
})

describe('summarize', () => {
  it('não inventa médias sem vídeos', () => {
    expect(summarize([])).toEqual({ posts: 0, views: 0, medianViews: null, engagement: null })
  })
  it('não divide por zero em vídeo sem views', () => {
    expect(summarize([video({ views: 0, likes: 2 })]).engagement).toBeNull()
    expect(engagementOf(video({ views: 0 }))).toBeNull()
  })
  it('soma todas as interações sobre as views', () => {
    const result = summarize([video({ likes: 5, comments: 1, shares: 2, saves: 2 }), video({ views: 300 })])
    expect(result).toEqual({ posts: 2, views: 400, medianViews: 200, engagement: 0.025 })
  })
})

describe('período', () => {
  it('conta hoje como o primeiro dos 7 dias', () => {
    const start = periodStart(7, now)
    const inside = video({ postedAt: at(12, 22, 0) })
    const outside = video({ postedAt: at(12, 21, 23) })
    expect(postedSince([inside, outside], start)).toEqual([inside])
  })
  it('devolve tudo sem limite de dias', () => {
    expect(postedSince([video({ postedAt: at(1, 1) })], periodStart(null, now))).toHaveLength(1)
  })
})

describe('postingDays', () => {
  it('termina hoje, atravessa o mês e agrupa posts do mesmo dia', () => {
    const days = postingDays([video(), video({ postedAt: at(12, 28, 1) }), video({ postedAt: at(12, 1) })], 28, now)
    expect(days).toHaveLength(28)
    expect(days.at(0)).toMatchObject({ day: '2026-12-01', posts: 1 })
    expect(days.at(-1)).toMatchObject({ day: '2026-12-28', posts: 2 })
  })
})

describe('followerGrowth', () => {
  it('exige dois dias medidos', () => {
    expect(followerGrowth([{ accountId: 1, day: '2026-12-28', followers: 10 }], null)).toBeNull()
  })
  it('soma contas e ignora medições fora do período', () => {
    const snapshots = [
      { accountId: 1, day: '2026-12-01', followers: 1 },
      { accountId: 1, day: '2026-12-25', followers: 100 },
      { accountId: 1, day: '2026-12-28', followers: 130 },
      { accountId: 2, day: '2026-12-25', followers: 50 },
      { accountId: 2, day: '2026-12-27', followers: 45 },
    ]
    expect(followerGrowth(snapshots, periodStart(7, now))).toBe(25)
  })
})

describe('timesMedian', () => {
  it('fica nulo com poucos vídeos ou mediana zero', () => {
    expect(timesMedian(video(), [video()])).toBeNull()
    expect(timesMedian(video(), Array.from({ length: 5 }, () => video({ views: 0 })))).toBeNull()
  })
  it('compara com a mediana da conta', () => {
    expect(timesMedian(video({ views: 350 }), Array.from({ length: 5 }, () => video()))).toBe(3.5)
  })
})
