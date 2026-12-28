import { Skia, type SkImage } from '@shopify/react-native-skia'

import { loadAsset, type AssetSource } from '../../assets'
import { createAssetCache, loadOnce } from '../../assets/cache'
import type { SkiaAtlas, SkiaFrame } from './SkiaRenderer'

const images = createAssetCache<AssetSource, SkImage>()
const atlases = createAssetCache<string, SkiaAtlas>()

/**
 * Decode a bundled or remote image. All calls with the same source share one
 * Promise, and so one `SkImage`: don't call `dispose()` on it. A load that
 * fails leaves the cache, so the next call loads again.
 */
export function loadSkiaImage(source: AssetSource): Promise<SkImage> {
  return loadOnce(images, source, () => decodeImage(source))
}

async function decodeImage(source: AssetSource): Promise<SkImage> {
  const asset = await loadAsset(source)
  const data = await Skia.Data.fromURI(asset.localUri)
  const image = Skia.Image.MakeImageFromEncoded(data)
  if (!image) {
    throw new Error(
      `SkiaRenderer: failed to decode image from ${asset.localUri}`,
    )
  }
  return image
}

/**
 * Load an image as an atlas. All calls with the same source and equal frames
 * share one Promise, so `use(loadSkiaAtlas(...))` works in a component, also
 * with a `gridFrames(...)` that makes a new array on each render.
 */
export function loadSkiaAtlas(
  source: AssetSource,
  frames?: ReadonlyArray<SkiaFrame>,
): Promise<SkiaAtlas> {
  return loadOnce(atlases, atlasKey(source, frames), () =>
    makeAtlas(source, frames),
  )
}

function atlasKey(
  source: AssetSource,
  frames?: ReadonlyArray<SkiaFrame>,
): string {
  // JSON keeps the module id 7 and the URL '7' apart.
  return JSON.stringify([
    source,
    frames?.map(({ x, y, width, height }) => [x, y, width, height]),
  ])
}

async function makeAtlas(
  source: AssetSource,
  frames?: ReadonlyArray<SkiaFrame>,
): Promise<SkiaAtlas> {
  const image = await loadSkiaImage(source)
  return {
    image,
    frames: frames ?? [
      { x: 0, y: 0, width: image.width(), height: image.height() },
    ],
  }
}

export interface GridFramesOptions {
  readonly frameWidth: number
  readonly frameHeight: number
  readonly columns: number
  readonly rows: number
  readonly count?: number
  readonly offsetX?: number
  readonly offsetY?: number
  readonly spacingX?: number
  readonly spacingY?: number
}

export function gridFrames(opts: GridFramesOptions): SkiaFrame[] {
  const {
    frameWidth,
    frameHeight,
    columns,
    rows,
    count = columns * rows,
    offsetX = 0,
    offsetY = 0,
    spacingX = 0,
    spacingY = 0,
  } = opts
  const out: SkiaFrame[] = []
  for (let i = 0; i < count; i++) {
    const c = i % columns
    const r = (i / columns) | 0
    out.push({
      x: offsetX + c * (frameWidth + spacingX),
      y: offsetY + r * (frameHeight + spacingY),
      width: frameWidth,
      height: frameHeight,
    })
  }
  return out
}
