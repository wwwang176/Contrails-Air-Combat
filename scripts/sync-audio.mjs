/**
 * 把音效與音樂從私有的音訊 repo 複製進 `public/`：`audio/*.mp3` → `public/audio/`、
 * `music/*` → `public/music/`。
 *
 * 【為什麼不在這個 repo】音效的授權只涵蓋用在遊戲成品裡，不能放在公開的 repo。
 * `public/audio/*.mp3` 與 `public/music/` 不進版控（.gitignore）；`public/audio/` 裡的
 * `manifest.json`（響度包絡）與 `limiter.js`（AudioWorklet）是遊戲自己的，照常進版控。
 *
 * 【來源】預設是簽出在旁邊的 `../Contrails-Air-Combat-audio`；部署（deploy-pages.yml）
 * 把它簽出在別處，用第一個參數傳進來。
 *
 * 【鏡像】`public/audio/` 裡來源沒有的 mp3 會刪掉。改名或移除的檔案不刪的話，本機的
 * 測試（檔案是否存在）會照舊通過，部署出去卻少檔。
 *
 * 來源不存在或一支 mp3 都沒有就以非零結束 —— 部署時不讓沒有聲音的網站發佈出去。
 */
import fs from 'node:fs'
import path from 'node:path'

const src = process.argv[2] ?? '../Contrails-Air-Combat-audio'

function fail(msg) {
  console.error(`sync-audio: ${msg}`)
  process.exit(1)
}

/** `from` 的檔案（符合 `keep`）複製到 `to`；`to` 裡符合 `keep` 而來源沒有的刪掉。回傳複製數。 */
function mirror(from, to, keep) {
  if (!fs.existsSync(from)) fail(`找不到 ${from}`)
  const names = fs.readdirSync(from).filter(keep)
  fs.mkdirSync(to, { recursive: true })
  for (const name of fs.readdirSync(to).filter(keep)) {
    if (!names.includes(name)) fs.rmSync(path.join(to, name))
  }
  for (const name of names) fs.copyFileSync(path.join(from, name), path.join(to, name))
  return names.length
}

const isMp3 = (name) => name.endsWith('.mp3')
const audio = mirror(path.join(src, 'audio'), 'public/audio', isMp3)
const music = mirror(path.join(src, 'music'), 'public/music', isMp3)
if (audio === 0) fail(`${src}/audio 裡沒有 mp3`)
if (music === 0) fail(`${src}/music 裡沒有 mp3`)
console.log(`sync-audio: 音效 ${audio} 支、音樂 ${music} 首（來源 ${src}）`)
