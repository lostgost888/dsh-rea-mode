import { win32 as path } from 'node:path'
import { lstat, readFile, realpath, rename, writeFile, mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { localPath } from './policy.js'

// Receipts contain a relative version identity, never an arbitrary command, URL or destination.
export const components = Object.freeze(['rea', 'java', 'ghidra', 'jadx', 'apktool', 'wabt'])
export function componentRoot(env = process.env) {
  if (!localPath(env.LOCALAPPDATA)) throw Error('storage')
  return path.join(env.LOCALAPPDATA, 'REA-Components')
}

export function receiptEntry(root, id, receipt) {
  if (!components.includes(id) || !receipt || typeof receipt.version !== 'string' ||
    !/^\d{1,6}(?:\.\d{1,6}){0,3}$/.test(receipt.version)) throw Error('receipt')
  const { version, digest, directory } = receipt
  if (id === 'rea') {
    if (typeof directory !== 'string' || !/^setup-[a-f0-9-]{36}$/.test(directory) ||
        typeof receipt.key !== 'string' || !/^[a-f0-9]{16}$/.test(receipt.key) ||
        typeof digest !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(digest)) throw Error('receipt')
    return path.join(root, id, directory, 'cache', '_npx', receipt.key, 'node_modules', '.bin', 'rea.cmd')
  }
  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest) || typeof directory !== 'string' ||
    !directory.startsWith(`${version}-${digest.slice(0,16)}-`) || !/^[a-f0-9]{12}$/.test(directory.slice(version.length + 18))) throw Error('receipt')
  const suffix = { java: '', ghidra: '', wabt: 'bin', jadx: `jadx-headless-mcp-${version}-all.jar`, apktool: 'apktool.cmd' }
  return path.join(root, id, directory, suffix[id])
}

async function safe(file, directory) {
  const st = await lstat(file)
  if (!(directory ? st.isDirectory() : st.isFile() && st.size < 4096) ||
      (await realpath(file)).toLowerCase() !== path.normalize(file).toLowerCase()) throw Error('storage')
}

export async function current(root, id) {
  if (!root) return
  if (!components.includes(id)) throw Error('receipt')
  const pointer = path.join(root, id, 'current.json')
  try { await safe(pointer, false) } catch (e) { if (e.code === 'ENOENT') return; throw e }
  const info = JSON.parse(await readFile(pointer, 'utf8'))
  return { pointer, info, entry: receiptEntry(root, id, info) }
}

export async function ensureStorage(root,id) {
  if (!components.includes(id) || root !== componentRoot()) throw Error('storage')
  await safe(path.dirname(root), true)
  for (const dir of [root, path.join(root,id)]) {
    try { await mkdir(dir) } catch (e) { if (e.code !== 'EEXIST') throw e }
    await safe(dir, true)
  }
}

export async function activate(root, id, info, signal) {
  receiptEntry(root, id, info)
  await ensureStorage(root,id)
  const pointer = path.join(root, id, 'current.json'), tmp = `${pointer}.${randomUUID()}.tmp`
  await current(root,id) // Never overwrite a foreign or unrecognized pointer.
  signal.throwIfAborted()
  await writeFile(tmp, JSON.stringify(info), { flag: 'wx' })
  signal.throwIfAborted()
  await rename(tmp,pointer)
}
