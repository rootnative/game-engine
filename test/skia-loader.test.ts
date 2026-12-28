import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fromURI: vi.fn(async (uri: string) => uri),
  decode: vi.fn(),
}))

vi.mock('@shopify/react-native-skia', () => ({
  Skia: {
    Data: { fromURI: mocks.fromURI },
    Image: { MakeImageFromEncoded: mocks.decode },
  },
}))
vi.mock('expo-asset', () => ({
  Asset: {
    fromModule: (id: number) => ({
      downloaded: true,
      localUri: `file:///bundle/${id}.png`,
    }),
  },
}))
vi.mock('expo-file-system', () => ({}))

import { clearAssetCache } from '../src/assets'
import {
  gridFrames,
  loadSkiaAtlas,
  loadSkiaImage,
} from '../src/renderers/skia/loader'

const grid = (columns: number) =>
  gridFrames({ frameWidth: 8, frameHeight: 8, columns, rows: 1 })

beforeEach(() => {
  clearAssetCache()
  mocks.fromURI.mockClear()
  mocks.decode.mockReset()
  mocks.decode.mockImplementation((uri: string) => ({
    uri,
    width: () => 32,
    height: () => 16,
  }))
})

describe('loadSkiaImage', () => {
  it('decodes each source one time', async () => {
    const first = loadSkiaImage(7)
    expect(loadSkiaImage(7)).toBe(first)
    await first
    expect(loadSkiaImage(7)).toBe(first)
    expect(mocks.decode).toHaveBeenCalledTimes(1)
    expect(await loadSkiaImage(8)).not.toBe(await first)
  })
})

describe('loadSkiaAtlas', () => {
  it('returns one shared Promise for each source', async () => {
    const first = loadSkiaAtlas(7)
    expect(loadSkiaAtlas(7)).toBe(first)
    await first
    expect(loadSkiaAtlas(7)).toBe(first)
    expect(loadSkiaAtlas(8)).not.toBe(first)
  })

  it('takes the full image as one frame when none is given', async () => {
    const atlas = await loadSkiaAtlas(7)
    expect(atlas.frames).toEqual([{ x: 0, y: 0, width: 32, height: 16 }])
  })

  // A render makes a new array each time, so the identity can't be the key.
  it('returns the same Promise for equal frames in a new array', () => {
    expect(loadSkiaAtlas(7, grid(4))).toBe(loadSkiaAtlas(7, grid(4)))
  })

  it('keeps two frame sets of one image apart, and decodes it one time', async () => {
    const [none, two, four] = await Promise.all([
      loadSkiaAtlas(7),
      loadSkiaAtlas(7, grid(2)),
      loadSkiaAtlas(7, grid(4)),
    ])
    expect([none, two, four].map((a) => a.frames.length)).toEqual([1, 2, 4])
    expect(two.image).toBe(four.image)
    expect(mocks.decode).toHaveBeenCalledTimes(1)
  })

  it('loads again after a failure', async () => {
    mocks.decode.mockReturnValueOnce(null)
    await expect(loadSkiaAtlas(7)).rejects.toThrow('failed to decode')
    await expect(loadSkiaAtlas(7)).resolves.toMatchObject({
      image: { uri: 'file:///bundle/7.png' },
    })
  })

  it('decodes again after clearAssetCache', async () => {
    const first = await loadSkiaAtlas(7)
    clearAssetCache()
    const second = await loadSkiaAtlas(7)
    expect(second.image).not.toBe(first.image)
    expect(mocks.decode).toHaveBeenCalledTimes(2)
  })
})
