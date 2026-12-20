/**
 * 从品牌源图生成全应用图标资源。
 * - 先对源图做 trim() 裁掉多余透明留白，保证任务栏/安装包图标视觉饱满。
 * - src/renderer/src/assets/flux-logo-ui.png：应用内展示 logo（透明底）
 * - resources/icon.png：白色圆角底 + 柔和阴影（高分辨率 512）
 * - resources/icon-transparent.png：透明底窗口图标（饱满居中）
 * - resources/icon.ico：Windows 多尺寸图标（256/128/64/48/32/24/20/16 逐尺寸渲染）
 * 用法：npm run icons:build
 */
import { writeFileSync } from 'fs'
import sharp from 'sharp'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')
const src = join(root, 'resources/logo-source.png')
const outUiLogo = join(root, 'src/renderer/src/assets/flux-logo-ui.png')
const outCard = join(root, 'resources/icon.png')
const outTransparent = join(root, 'resources/icon-transparent.png')
const outIco = join(root, 'resources/icon.ico')

const SIZE = 512
const UI_SIZE = 1024
const ICO_SIZES = [256, 128, 64, 48, 32, 24, 20, 16]

/** 预先裁掉源图透明留白，确保后续所有尺寸的可见占比精准可控 */
const trimmedSourceBuffer = await sharp(src).trim({ threshold: 10 }).png().toBuffer()

async function logoBuffer(maxSize) {
  return sharp(trimmedSourceBuffer)
    .resize(maxSize, maxSize, {
      fit: 'contain',
      kernel: 'lanczos3',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer()
}

/** 针对不同尺寸单独合成白卡图标，避免把大模糊阴影二次缩进 16/24/32px 导致发糊 */
async function renderCardIcon(size) {
  const isSmall = size <= 48
  const cardRatio = isSmall ? 0.96 : 0.92
  const logoRatio = isSmall ? 0.80 : 0.76
  const cardSize = Math.round(size * cardRatio)
  const cardPos = (size - cardSize) / 2
  const radius = Math.round(cardSize * 0.22)
  const logoSize = Math.max(1, Math.round(cardSize * logoRatio))
  const strokeWidth = isSmall ? Math.max(0.75, size * 0.025) : 1.5

  const shadowDef = isSmall
    ? ''
    : `<defs>
        <filter id="shadow" x="-12%" y="-12%" width="124%" height="124%">
          <feDropShadow dx="0" dy="${Math.max(1, Math.round(size * 0.018))}" stdDeviation="${Math.max(1, Math.round(size * 0.02))}" flood-color="#000000" flood-opacity="0.16" />
        </filter>
      </defs>`
  const filterAttr = isSmall ? '' : 'filter="url(#shadow)"'

  const cardSvg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      ${shadowDef}
      <rect x="${cardPos}" y="${cardPos}" width="${cardSize}" height="${cardSize}" rx="${radius}" ry="${radius}" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="${strokeWidth}" ${filterAttr} />
    </svg>
  `)

  const logo = await logoBuffer(logoSize)
  return sharp({
    create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([
      { input: cardSvg, gravity: 'center' },
      { input: logo, gravity: 'center' },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer()
}

/* UI logo：透明底 1024 直接展示（保留适度呼吸感） */
const uiLogo = await sharp(src)
  .resize(UI_SIZE, UI_SIZE, {
    fit: 'contain',
    kernel: 'lanczos3',
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  })
  .png()
  .toBuffer()
await sharp(uiLogo).png().toFile(outUiLogo)

/* 512px 白卡版 */
const cardPng = await renderCardIcon(SIZE)
await sharp(cardPng).png().toFile(outCard)

/* 透明底窗口图标：裁边后约占 84% 画布，不再缩成小点 */
const transparentLogo = await logoBuffer(Math.round(SIZE * 0.84))
await sharp({
  create: { width: SIZE, height: SIZE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
})
  .composite([{ input: transparentLogo, gravity: 'center' }])
  .png()
  .toFile(outTransparent)

/* Windows .ico：逐尺寸矢量合成，保证 16/20/24/32/48/64/128/256 全清晰 */
function buildIco(pngs) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  const entries = []
  let offset = 6 + pngs.length * 16
  for (const { size, data } of pngs) {
    const entry = Buffer.alloc(16)
    entry[0] = size >= 256 ? 0 : size
    entry[1] = size >= 256 ? 0 : size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(data.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += data.length
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)])
}

const icoPngs = await Promise.all(
  ICO_SIZES.map(async (size) => ({
    size,
    data: await renderCardIcon(size),
  })),
)
writeFileSync(outIco, buildIco(icoPngs))

console.log('[icons:build] wrote', outUiLogo)
console.log('[icons:build] wrote', outCard)
console.log('[icons:build] wrote', outTransparent)
console.log('[icons:build] wrote', outIco, `(${ICO_SIZES.join(', ')})`)
