/**
 * A small, dependency-free GIF89a encoder, written for one job: turning browser screenshots of the Booma app into a README demo.
 *
 *   decodePng(buffer)                      -> { width, height, rgba }   (8-bit, non-interlaced RGB or RGBA: what Chrome writes)
 *   buildPalette(rgbaFrames, { fixed })    -> Uint8Array(768)           (median cut over every frame; `fixed` colours are kept exactly)
 *   quantize(rgba, palette, cache)         -> Uint8Array(width*height)  (palette indices, nearest colour, no dithering: UI is flat colour)
 *   lzwEncode(indices, minCodeSize)        -> Uint8Array                (the GIF flavour of LZW, variable code size, dictionary resets)
 *   encodeGif({ width, height, palette, frames, loop }) -> Buffer       (frames: [{ x, y, w, h, indices, delay }], delay in 1/100 s)
 *   toFrames(indexedFrames, width, height) -> frames                    (keeps only the rectangle that changed between frames)
 *
 * It is tested against an independent decoder in tests/gif.test.mjs (round trips, dictionary resets, sub-rectangle frames).
 * Not a general image library: no dithering, no transparency, no interlace. Flat dark UI with a handful of colours is what it is for.
 */
import { inflateSync } from 'node:zlib'

/* ---------------------------------------------------------------- PNG */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export function decodePng(buf) {
  for (let i = 0; i < 8; i++) if (buf[i] !== PNG_SIGNATURE[i]) throw new Error('not a PNG')
  let pos = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idat = []
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    pos += 12 + len
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`unsupported PNG (bit depth ${bitDepth}, colour type ${colorType}, interlace ${interlace})`)
  }
  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(idat))
  if (raw.length < height * (stride + 1)) throw new Error('truncated PNG data')
  const rgba = Buffer.alloc(width * height * 4)
  let prev = new Uint8Array(stride)
  let cur = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride)
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? cur[i - bpp] : 0
      const up = prev[i]
      const upLeft = i >= bpp ? prev[i - bpp] : 0
      let v
      switch (filter) {
        case 0: v = line[i]; break
        case 1: v = line[i] + left; break
        case 2: v = line[i] + up; break
        case 3: v = line[i] + ((left + up) >> 1); break
        case 4: {
          const p = left + up - upLeft
          const pa = Math.abs(p - left)
          const pb = Math.abs(p - up)
          const pc = Math.abs(p - upLeft)
          v = line[i] + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)
          break
        }
        default: throw new Error(`bad PNG filter ${filter}`)
      }
      cur[i] = v & 255
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      rgba[o] = cur[x * bpp]
      rgba[o + 1] = cur[x * bpp + 1]
      rgba[o + 2] = cur[x * bpp + 2]
      rgba[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255
    }
    const t = prev
    prev = cur
    cur = t
  }
  return { width, height, rgba }
}

/* ---------------------------------------------------------------- palette (median cut) */

/**
 * One palette for the whole animation, so colours do not flicker between frames. `fixed` colours ([r, g, b]) are placed first and
 * kept exactly (the brand colours must not drift); the rest is a median cut over a 15-bit histogram of every pixel of every frame.
 */
export function buildPalette(rgbaFrames, opts = {}) {
  const fixed = (opts.fixed || []).slice(0, 255)
  const count = new Float64Array(32768)
  const sumR = new Float64Array(32768)
  const sumG = new Float64Array(32768)
  const sumB = new Float64Array(32768)
  for (const rgba of rgbaFrames) {
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i]
      const g = rgba[i + 1]
      const b = rgba[i + 2]
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
      count[key]++
      sumR[key] += r
      sumG[key] += g
      sumB[key] += b
    }
  }
  const bins = []
  for (let k = 0; k < 32768; k++) {
    if (count[k] > 0) bins.push({ n: count[k], r: sumR[k] / count[k], g: sumG[k] / count[k], b: sumB[k] / count[k] })
  }
  const want = 256 - fixed.length
  let boxes = [bins]
  const range = (box, ch) => {
    let lo = 255
    let hi = 0
    for (const b of box) {
      if (b[ch] < lo) lo = b[ch]
      if (b[ch] > hi) hi = b[ch]
    }
    return hi - lo
  }
  while (boxes.length < want) {
    // split the box that is widest in any channel, weighted a little by how many pixels it holds
    let best = -1
    let bestScore = 0
    let bestCh = 'r'
    boxes.forEach((box, i) => {
      if (box.length < 2) return
      for (const ch of ['r', 'g', 'b']) {
        const score = range(box, ch) * Math.sqrt(box.reduce((s, b) => s + b.n, 0))
        if (score > bestScore) {
          bestScore = score
          best = i
          bestCh = ch
        }
      }
    })
    if (best < 0) break
    const box = boxes[best].slice().sort((a, b) => a[bestCh] - b[bestCh])
    const total = box.reduce((s, b) => s + b.n, 0)
    let acc = 0
    let cut = 1
    for (let i = 0; i < box.length - 1; i++) {
      acc += box[i].n
      cut = i + 1
      if (acc >= total / 2) break
    }
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut))
  }
  const colours = fixed.map((c) => [...c])
  for (const box of boxes) {
    const n = box.reduce((s, b) => s + b.n, 0) || 1
    colours.push([
      Math.round(box.reduce((s, b) => s + b.r * b.n, 0) / n),
      Math.round(box.reduce((s, b) => s + b.g * b.n, 0) / n),
      Math.round(box.reduce((s, b) => s + b.b * b.n, 0) / n),
    ])
  }
  const palette = new Uint8Array(768)
  colours.slice(0, 256).forEach((c, i) => palette.set(c, i * 3))
  return palette
}

/** Nearest palette index for every pixel. `cache` (a Map) can be shared between frames: UI colours repeat a lot. */
export function quantize(rgba, palette, cache = new Map()) {
  const out = new Uint8Array(rgba.length / 4)
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    const key = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]
    let idx = cache.get(key)
    if (idx === undefined) {
      let bestD = Infinity
      idx = 0
      for (let c = 0; c < 256; c++) {
        const dr = rgba[i] - palette[c * 3]
        const dg = rgba[i + 1] - palette[c * 3 + 1]
        const db = rgba[i + 2] - palette[c * 3 + 2]
        const d = dr * dr * 3 + dg * dg * 4 + db * db * 2 // a little perceptual weighting: green counts most, blue least
        if (d < bestD) {
          bestD = d
          idx = c
          if (d === 0) break
        }
      }
      cache.set(key, idx)
    }
    out[p] = idx
  }
  return out
}

/* ---------------------------------------------------------------- LZW (GIF flavour) */

export function lzwEncode(pixels, minCodeSize = 8) {
  const clear = 1 << minCodeSize
  const eoi = clear + 1
  let codeSize = minCodeSize + 1
  let nextCode = eoi + 1
  let table = new Map()
  const out = []
  let bits = 0
  let nbits = 0
  const emit = (code) => {
    bits |= code << nbits
    nbits += codeSize
    while (nbits >= 8) {
      out.push(bits & 255)
      bits >>>= 8
      nbits -= 8
    }
  }
  emit(clear)
  if (pixels.length === 0) {
    emit(eoi)
    if (nbits > 0) out.push(bits & 255)
    return Uint8Array.from(out)
  }
  let cur = pixels[0]
  for (let i = 1; i < pixels.length; i++) {
    const k = pixels[i]
    const key = (cur << 8) | k
    const hit = table.get(key)
    if (hit !== undefined) {
      cur = hit
      continue
    }
    emit(cur)
    if (nextCode === 4096) {
      emit(clear)
      table = new Map()
      nextCode = eoi + 1
      codeSize = minCodeSize + 1
    } else {
      if (nextCode >= 1 << codeSize) codeSize++
      table.set(key, nextCode++)
    }
    cur = k
  }
  emit(cur)
  emit(eoi)
  if (nbits > 0) out.push(bits & 255)
  return Uint8Array.from(out)
}

/* ---------------------------------------------------------------- frames and the file */

/**
 * Turn full-size palette-index frames ({ indices, delay }) into frames that carry only the rectangle that changed since the
 * previous one. A frame identical to the one before it is dropped and its time is added to the previous frame, so a "hold" costs nothing.
 */
export function toFrames(indexed, width, height) {
  const frames = []
  let prev = null
  for (const f of indexed) {
    if (!prev) {
      frames.push({ x: 0, y: 0, w: width, h: height, indices: f.indices, delay: f.delay })
      prev = f.indices
      continue
    }
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    for (let y = 0; y < height; y++) {
      const row = y * width
      for (let x = 0; x < width; x++) {
        if (f.indices[row + x] !== prev[row + x]) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
    }
    if (maxX < 0) {
      frames[frames.length - 1].delay += f.delay
      continue
    }
    const w = maxX - minX + 1
    const h = maxY - minY + 1
    const sub = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) sub.set(f.indices.subarray((minY + y) * width + minX, (minY + y) * width + minX + w), y * w)
    frames.push({ x: minX, y: minY, w, h, indices: sub, delay: f.delay })
    prev = f.indices
  }
  return frames
}

const u16 = (n) => [n & 255, (n >> 8) & 255]

export function encodeGif({ width, height, palette, frames, loop = 0 }) {
  if (palette.length !== 768) throw new Error('palette must be 256 colours (768 bytes)')
  const bytes = []
  const push = (...v) => bytes.push(...v)
  for (const ch of 'GIF89a') push(ch.charCodeAt(0))
  push(...u16(width), ...u16(height), 0xf7, 0, 0) // global colour table, 256 entries
  for (let i = 0; i < 768; i++) push(palette[i])
  push(0x21, 0xff, 0x0b)
  for (const ch of 'NETSCAPE2.0') push(ch.charCodeAt(0))
  push(0x03, 0x01, ...u16(loop), 0x00) // loop count (0 = forever)
  for (const f of frames) {
    const delay = Math.max(2, Math.min(65535, Math.round(f.delay))) // browsers treat shorter delays as 10 ms or more
    push(0x21, 0xf9, 0x04, 0x04, ...u16(delay), 0, 0x00) // disposal: leave in place, so a sub-rectangle frame draws over the last
    push(0x2c, ...u16(f.x), ...u16(f.y), ...u16(f.w), ...u16(f.h), 0x00)
    push(8) // minimum code size for a 256-colour palette
    const data = lzwEncode(f.indices, 8)
    for (let i = 0; i < data.length; i += 255) {
      const chunk = data.subarray(i, Math.min(data.length, i + 255))
      push(chunk.length)
      for (const b of chunk) bytes.push(b)
    }
    push(0x00)
  }
  push(0x3b)
  return Buffer.from(bytes)
}
