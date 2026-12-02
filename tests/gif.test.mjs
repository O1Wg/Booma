/*
 * The GIF encoder behind the README demo (scripts/lib/gif.mjs). It is hand-written, so it is checked against an INDEPENDENT
 * decoder written here: a textbook LZW decoder and a small GIF parser that composes frames the way a browser does.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { decodePng, buildPalette, quantize, lzwEncode, encodeGif, toFrames } from '../scripts/lib/gif.mjs'

/* ---------------------------------------------------------------- an independent decoder */

function lzwDecode(data, minCodeSize) {
  const clear = 1 << minCodeSize
  const eoi = clear + 1
  let codeSize = minCodeSize + 1
  let next = eoi + 1
  let dict = []
  const reset = () => {
    dict = []
    for (let i = 0; i < clear; i++) dict[i] = [i]
    dict[clear] = []
    dict[eoi] = []
    next = eoi + 1
    codeSize = minCodeSize + 1
  }
  reset()
  let bitPos = 0
  const out = []
  let prev = null
  const read = () => {
    let v = 0
    for (let i = 0; i < codeSize; i++) {
      const byte = data[bitPos >> 3]
      if (byte === undefined) return null
      v |= ((byte >> (bitPos & 7)) & 1) << i
      bitPos++
    }
    return v
  }
  for (;;) {
    const code = read()
    if (code === null) throw new Error('ran out of data before the end-of-information code')
    if (code === clear) {
      reset()
      prev = null
      continue
    }
    if (code === eoi) break
    let entry
    if (code < next && dict[code]) entry = dict[code]
    else if (code === next && prev) entry = [...prev, prev[0]]
    else throw new Error(`bad code ${code} (next ${next})`)
    for (const b of entry) out.push(b)
    if (prev) {
      dict[next++] = [...prev, entry[0]]
      if (next === 1 << codeSize && codeSize < 12) codeSize++
    }
    prev = entry
  }
  return out
}

/** Parse a GIF and return { width, height, palette, loop, frames: [{ delay, canvas }] } with each canvas the composed full image. */
function parseGif(buf) {
  assert.equal(buf.toString('ascii', 0, 6), 'GIF89a')
  const width = buf.readUInt16LE(6)
  const height = buf.readUInt16LE(8)
  const packed = buf[10]
  assert.ok(packed & 0x80, 'has a global colour table')
  const size = 3 * (1 << ((packed & 7) + 1))
  let pos = 13
  const palette = buf.subarray(pos, pos + size)
  pos += size
  let loop = null
  const canvas = new Uint8Array(width * height)
  const frames = []
  let delay = 0
  for (;;) {
    const b = buf[pos++]
    if (b === 0x3b) break
    if (b === 0x21) {
      const label = buf[pos++]
      if (label === 0xf9) {
        assert.equal(buf[pos], 4)
        delay = buf.readUInt16LE(pos + 2)
        assert.equal((buf[pos + 1] >> 2) & 7, 1, 'disposal: do not dispose')
      } else if (label === 0xff) {
        const name = buf.toString('ascii', pos + 1, pos + 12)
        if (name === 'NETSCAPE2.0') loop = buf.readUInt16LE(pos + 14)
      }
      while (buf[pos] !== 0) pos += buf[pos] + 1
      pos++
    } else if (b === 0x2c) {
      const x = buf.readUInt16LE(pos)
      const y = buf.readUInt16LE(pos + 2)
      const w = buf.readUInt16LE(pos + 4)
      const h = buf.readUInt16LE(pos + 6)
      assert.equal(buf[pos + 8], 0, 'no local table, no interlace')
      pos += 9
      const minCode = buf[pos++]
      const data = []
      while (buf[pos] !== 0) {
        for (let i = 0; i < buf[pos]; i++) data.push(buf[pos + 1 + i])
        pos += buf[pos] + 1
      }
      pos++
      const px = lzwDecode(data, minCode)
      assert.equal(px.length, w * h, 'the frame decodes to exactly its pixels')
      for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) canvas[(y + r) * width + x + c] = px[r * w + c]
      frames.push({ delay, canvas: canvas.slice() })
    } else throw new Error(`unexpected block 0x${b.toString(16)} at ${pos - 1}`)
  }
  assert.equal(pos, buf.length, 'nothing after the trailer')
  return { width, height, palette, loop, frames }
}

/** Deterministic pseudo-random bytes (no Math.random: a failing run can be repeated). */
function prng(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s >>> 24
  }
}

/* ---------------------------------------------------------------- LZW */

test('lzw: round trips noise, flat runs, gradients and a single pixel (crossing dictionary resets and code-size changes)', () => {
  const rnd = prng(7)
  const cases = {
    'noise, 256 symbols': Uint8Array.from({ length: 20000 }, () => rnd()),
    'flat': new Uint8Array(30000),
    'two-colour stripes': Uint8Array.from({ length: 12000 }, (_, i) => ((i >> 3) & 1) * 200),
    'gradient rows': Uint8Array.from({ length: 160 * 100 }, (_, i) => (i % 160) + ((i / 160) | 0)),
    'one pixel': Uint8Array.of(7),
    'two pixels': Uint8Array.of(3, 3),
  }
  for (const [name, pixels] of Object.entries(cases)) {
    const decoded = lzwDecode(lzwEncode(pixels, 8), 8)
    assert.equal(decoded.length, pixels.length, `${name}: length`)
    assert.ok(decoded.every((v, i) => v === pixels[i]), `${name}: content`)
  }
})

test('lzw: smaller code sizes and the empty image work too', () => {
  const rnd = prng(11)
  const four = Uint8Array.from({ length: 9000 }, () => rnd() & 3)
  assert.deepEqual(lzwDecode(lzwEncode(four, 2), 2), [...four])
  const sixteen = Uint8Array.from({ length: 9000 }, () => rnd() & 15)
  assert.deepEqual(lzwDecode(lzwEncode(sixteen, 4), 4), [...sixteen])
  assert.deepEqual(lzwDecode(lzwEncode(new Uint8Array(0), 8), 8), [])
})

test('lzw: flat colour compresses (the UI is mostly flat), noise does not blow up', () => {
  assert.ok(lzwEncode(new Uint8Array(100000), 8).length < 1500, 'a flat frame is tiny')
  const rnd = prng(3)
  const noise = Uint8Array.from({ length: 10000 }, () => rnd())
  assert.ok(lzwEncode(noise, 8).length < 10000 * 1.5, 'noise expands by at most the code-size overhead')
})

/* ---------------------------------------------------------------- the file */

function paletteOf(...colours) {
  const p = new Uint8Array(768)
  colours.forEach((c, i) => p.set(c, i * 3))
  return p
}

test('encodeGif: a valid GIF89a that loops forever, whose frames compose back to the originals', () => {
  const W = 40
  const H = 30
  const rnd = prng(5)
  const base = Uint8Array.from({ length: W * H }, () => (rnd() & 1 ? 1 : 0))
  const a = base.slice()
  const b = base.slice()
  for (let y = 5; y < 12; y++) for (let x = 10; x < 25; x++) b[y * W + x] = 2 // a changed rectangle
  const c = b.slice()
  c[29 * W + 39] = 3 // a single changed pixel in a far corner
  const indexed = [
    { indices: a, delay: 50 },
    { indices: b, delay: 10 },
    { indices: b.slice(), delay: 25 }, // identical to the previous: merged into it
    { indices: c, delay: 12 },
  ]
  const frames = toFrames(indexed, W, H)
  assert.equal(frames.length, 3, 'the identical frame was merged')
  assert.deepEqual([frames[1].x, frames[1].y, frames[1].w, frames[1].h], [10, 5, 15, 7], 'only the changed rectangle is stored')
  assert.deepEqual([frames[2].x, frames[2].y, frames[2].w, frames[2].h], [39, 29, 1, 1])
  assert.equal(frames[1].delay, 35, 'the held frame added its time to the one before')
  const gif = parseGif(encodeGif({ width: W, height: H, palette: paletteOf([0, 0, 0], [255, 255, 255], [255, 188, 104], [105, 109, 113]), frames, loop: 0 }))
  assert.equal(gif.width, W)
  assert.equal(gif.height, H)
  assert.equal(gif.loop, 0, 'loops forever')
  assert.equal(gif.frames.length, 3)
  assert.deepEqual(gif.frames.map((f) => f.delay), [50, 35, 12])
  assert.deepEqual([...gif.frames[0].canvas], [...a])
  assert.deepEqual([...gif.frames[1].canvas], [...b])
  assert.deepEqual([...gif.frames[2].canvas], [...c])
  assert.deepEqual([...gif.palette.subarray(0, 12)], [0, 0, 0, 255, 255, 255, 255, 188, 104, 105, 109, 113])
})

test('encodeGif: a large frame is split into sub-blocks of at most 255 bytes and still decodes', () => {
  const W = 200
  const H = 150
  const rnd = prng(9)
  const noisy = Uint8Array.from({ length: W * H }, () => rnd())
  const buf = encodeGif({ width: W, height: H, palette: new Uint8Array(768), frames: [{ x: 0, y: 0, w: W, h: H, indices: noisy, delay: 10 }] })
  assert.deepEqual([...parseGif(buf).frames[0].canvas], [...noisy])
})

test('encodeGif: refuses a palette that is not 256 colours', () => {
  assert.throws(() => encodeGif({ width: 1, height: 1, palette: new Uint8Array(30), frames: [] }), /256/)
})

test('toFrames: delays are never shorter than a browser will honour, and a no-change sequence is one frame', () => {
  const same = new Uint8Array(16)
  const frames = toFrames([{ indices: same, delay: 3 }, { indices: same.slice(), delay: 3 }, { indices: same.slice(), delay: 3 }], 4, 4)
  assert.equal(frames.length, 1)
  assert.equal(frames[0].delay, 9)
  const gif = parseGif(encodeGif({ width: 4, height: 4, palette: new Uint8Array(768), frames: [{ ...frames[0], delay: 0 }] }))
  assert.equal(gif.frames[0].delay, 2, 'a zero delay is raised to 2 hundredths of a second')
})

/* ---------------------------------------------------------------- PNG */

/** Build a PNG the long way, with a chosen filter per row, using filters implemented here (not the ones under test). */
function makePng(width, height, pixels, colorType, filters) {
  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const rows = []
  for (let y = 0; y < height; y++) rows.push(pixels.slice(y * stride, (y + 1) * stride))
  const out = []
  for (let y = 0; y < height; y++) {
    const f = filters[y % filters.length]
    out.push(f)
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? rows[y][i - bpp] : 0
      const up = y > 0 ? rows[y - 1][i] : 0
      const upLeft = y > 0 && i >= bpp ? rows[y - 1][i - bpp] : 0
      let predict = 0
      if (f === 1) predict = left
      else if (f === 2) predict = up
      else if (f === 3) predict = Math.floor((left + up) / 2)
      else if (f === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - upLeft)
        predict = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      }
      out.push((rows[y][i] - predict) & 255)
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    return Buffer.concat([len, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)]) // the decoder does not verify the CRC
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(out))), chunk('IEND', Buffer.alloc(0))])
}

test('decodePng: all five filters, RGBA and RGB', () => {
  const rnd = prng(21)
  const W = 13
  const H = 10
  const rgba = Uint8Array.from({ length: W * H * 4 }, () => rnd())
  const decoded = decodePng(makePng(W, H, rgba, 6, [0, 1, 2, 3, 4]))
  assert.equal(decoded.width, W)
  assert.equal(decoded.height, H)
  assert.deepEqual([...decoded.rgba], [...rgba])
  const rgb = Uint8Array.from({ length: W * H * 3 }, () => rnd())
  const d2 = decodePng(makePng(W, H, rgb, 2, [4, 3, 2, 1, 0]))
  for (let p = 0; p < W * H; p++) {
    assert.deepEqual([d2.rgba[p * 4], d2.rgba[p * 4 + 1], d2.rgba[p * 4 + 2], d2.rgba[p * 4 + 3]], [rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2], 255])
  }
})

test('decodePng: refuses what it cannot decode instead of producing garbage', () => {
  assert.throws(() => decodePng(Buffer.from('not a png at all')), /not a PNG/)
  const rgba = new Uint8Array(4 * 4 * 4)
  const good = makePng(4, 4, rgba, 6, [0])
  const interlaced = Buffer.from(good)
  interlaced[8 + 8 + 12] = 1 // IHDR interlace byte
  assert.throws(() => decodePng(interlaced), /unsupported PNG/)
  const palettePng = Buffer.from(good)
  palettePng[8 + 8 + 9] = 3 // colour type 3 (palette)
  assert.throws(() => decodePng(palettePng), /unsupported PNG/)
})

/* ---------------------------------------------------------------- palette */

test('palette: fixed brand colours come first and are kept exactly; a few-colour image maps back to its exact colours', () => {
  const BRAND = [[20, 20, 20], [255, 188, 104], [255, 255, 255], [105, 109, 113]]
  const extras = [[180, 184, 188], [28, 28, 28], [255, 122, 110], [74, 78, 82], [138, 142, 146], [36, 36, 36], [154, 158, 162]]
  const colours = [...BRAND, ...extras]
  const rgba = new Uint8Array(colours.length * 50 * 4)
  colours.forEach((c, k) => {
    for (let i = 0; i < 50; i++) rgba.set([c[0], c[1], c[2], 255], (k * 50 + i) * 4)
  })
  const palette = buildPalette([rgba], { fixed: BRAND })
  BRAND.forEach((c, i) => assert.deepEqual([...palette.subarray(i * 3, i * 3 + 3)], c, `brand colour ${i} is exact and first`))
  const indices = quantize(rgba, palette)
  for (let p = 0; p < indices.length; p++) {
    assert.deepEqual([...palette.subarray(indices[p] * 3, indices[p] * 3 + 3)], [rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]], `pixel ${p} keeps its colour`)
  }
})

test('palette: a photo-like spread of colours still fits 256 entries and every index is valid', () => {
  const rnd = prng(33)
  const rgba = new Uint8Array(40000 * 4)
  for (let i = 0; i < rgba.length; i += 4) rgba.set([rnd(), rnd(), rnd(), 255], i)
  const palette = buildPalette([rgba], { fixed: [[0, 0, 0]] })
  assert.equal(palette.length, 768)
  const idx = quantize(rgba, palette)
  assert.ok(idx.every((v) => v >= 0 && v < 256))
  // nearest colour: mean error is modest even for random colour noise (a loose bound, it is only a sanity check)
  let err = 0
  for (let p = 0; p < idx.length; p++) for (let ch = 0; ch < 3; ch++) err += Math.abs(rgba[p * 4 + ch] - palette[idx[p] * 3 + ch])
  assert.ok(err / (idx.length * 3) < 40, `mean channel error ${(err / (idx.length * 3)).toFixed(1)}`)
})
