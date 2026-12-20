// M1 tests: the reading layer, with no DSH and no real session data needed.
// Fixtures are real zstd frames built in the test, so the multi-frame path is
// exercised exactly the way DSH writes it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

import {
  createIncrementalScanner,
  decodeFrames,
  decodeFramesWithStatus,
  defaultSessionRoots,
  listSessionLogs,
  parseJsonl,
  readSessionLog,
  scanSessions,
} from '../lib/scan.mjs'

function compress(text) {
  return zlib.zstdCompressSync(Buffer.from(text, 'utf8'))
}

function makeTempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-usage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writeSession(dir, project, sessionId, fileName, frames) {
  const target = path.join(dir, project, sessionId)
  mkdirSync(target, { recursive: true })
  const file = path.join(target, fileName)
  writeFileSync(file, Buffer.concat(frames))
  return file
}

test('decodeFrames decodes concatenated frames', () => {
  const joined = Buffer.concat([compress('{"a":1}\n'), compress('{"b":2}\n')])
  assert.equal(decodeFrames(joined).toString('utf8'), '{"a":1}\n{"b":2}\n')
})

test('decodeFrames handles an empty buffer', () => {
  assert.equal(decodeFrames(Buffer.alloc(0)).length, 0)
})

test('decodeFramesWithStatus preserves valid prefix when the trailing frame is mid-flush', () => {
  const valid = compress('{"type":"session","id":"s1"}\n')
  const tail = compress('{"type":"turn/start","turn":1}\n')
  // Cut the second frame in half to simulate an active session mid-flush.
  const partial = Buffer.concat([valid, tail.subarray(0, Math.floor(tail.length / 2))])
  const result = decodeFramesWithStatus(partial)
  assert.equal(result.truncatedTail, true)
  assert.equal(result.buffer.toString('utf8'), '{"type":"session","id":"s1"}\n')

  // A corrupt first frame at byte 0 still throws so broken files are reported.
  assert.throws(() => decodeFramesWithStatus(Buffer.from('not zstd')), /not a zstd frame/)
})

test('parseJsonl keeps valid lines and counts broken ones', () => {
  const { events, badLines } = parseJsonl('{"x":1}\nnot json\n\n{"y":2}\n')
  assert.equal(events.length, 2)
  assert.deepEqual(events[1], { y: 2 })
  assert.equal(badLines, 1)
})

test('listSessionLogs keeps only the newest version per session', (t) => {
  const dir = makeTempDir(t)
  writeSession(dir, '--project--', 'session-a', 'session.v3.jsonl.zstd', [compress('{"v":3}\n')])
  writeSession(dir, '--project--', 'session-a', 'session.v4.jsonl.zstd', [compress('{"v":4}\n')])
  writeSession(dir, '--project--', 'session-b', 'session.jsonl.zstd', [compress('{"v":0}\n')])
  writeFileSync(path.join(dir, '--project--', 'session-a', 'session.lock'), '')

  const logs = listSessionLogs([dir])
  assert.equal(logs.length, 2)
  assert.equal(logs.find((l) => l.sessionId === 'session-a').version, 4)
  assert.equal(logs.find((l) => l.sessionId === 'session-b').version, 0)
})

test('readSessionLog reads a multi-frame log end to end', (t) => {
  const dir = makeTempDir(t)
  const file = writeSession(dir, '--project--', 'session-a', 'session.v4.jsonl.zstd', [
    compress('{"type":"turn/start","turn":1}\n'),
    compress('{"type":"turn/end","turn":1}\n'),
  ])

  const log = readSessionLog(file)
  assert.equal(log.sessionId, 'session-a')
  assert.equal(log.projectDir, '--project--')
  assert.equal(log.version, 4)
  assert.equal(log.events.length, 2)
  assert.equal(log.events[1].type, 'turn/end')
  assert.equal(log.badLines, 0)
  assert.equal(log.truncatedTail, false)
})

test('scanSessions keeps good sessions when one file is corrupt', (t) => {
  const dir = makeTempDir(t)
  writeSession(dir, '--project--', 'session-good', 'session.v1.jsonl.zstd', [
    compress('{"type":"session"}\n'),
  ])
  const broken = writeSession(dir, '--project--', 'session-bad', 'session.v1.jsonl.zstd', [])
  writeFileSync(broken, Buffer.from('this is not zstd'))

  const { sessions, errors } = scanSessions({ roots: [dir] })
  assert.equal(sessions.length, 1)
  assert.equal(sessions[0].sessionId, 'session-good')
  assert.equal(errors.length, 1)
  assert.match(errors[0].path, /session-bad/)
})

test('defaultSessionRoots prefers DSH_HOME and falls back to ~/.dsh', () => {
  const withHome = defaultSessionRoots({ DSH_HOME: '/tmp/harness' }, '/Users/example')
  assert.equal(withHome[0], path.join('/tmp/harness', 'sessions'))
  assert.equal(withHome[1], path.join('/Users/example', '.dsh', 'sessions'))

  const withoutHome = defaultSessionRoots({}, '/Users/example')
  assert.equal(withoutHome.length, 1)
})

test('createIncrementalScanner re-reads only changed files and evicts deleted ones', async (t) => {
  const dir = makeTempDir(t)
  const fileA = writeSession(dir, '--project--', 'session-a', 'session.v1.jsonl.zstd', [
    compress('{"type":"session","id":"session-a"}\n'),
  ])
  const fileB = writeSession(dir, '--project--', 'session-b', 'session.v1.jsonl.zstd', [
    compress('{"type":"session","id":"session-b"}\n'),
  ])

  const reads = []
  const scan = createIncrementalScanner({
    read(filePath) {
      reads.push(path.basename(path.dirname(filePath)))
      return readSessionLog(filePath)
    },
    summarize(session) {
      return { sessionId: session.sessionId, count: session.events.length }
    },
  })

  const first = await scan({ roots: [dir] })
  assert.equal(first.sessions.length, 2)
  assert.deepEqual(first.cache, { hits: 0, misses: 2, entries: 2 })
  assert.deepEqual(reads, ['session-a', 'session-b'])

  // Second scan with no disk changes: 100% cache hit, zero reads.
  reads.length = 0
  const second = await scan({ roots: [dir] })
  assert.deepEqual(second.cache, { hits: 2, misses: 0, entries: 2 })
  assert.deepEqual(reads, [])

  // Append a frame to session-a: only session-a is re-read.
  writeFileSync(
    fileA,
    Buffer.concat([
      compress('{"type":"session","id":"session-a"}\n'),
      compress('{"type":"turn/start","turn":1}\n'),
    ]),
  )
  utimesSync(fileA, new Date(Date.now() + 2_000), new Date(Date.now() + 2_000))
  reads.length = 0
  const third = await scan({ roots: [dir] })
  assert.deepEqual(third.cache, { hits: 1, misses: 1, entries: 2 })
  assert.deepEqual(reads, ['session-a'])
  assert.equal(third.sessions.find((s) => s.sessionId === 'session-a').count, 2)

  // Delete session-b: its stale entry is evicted from the cache.
  rmSync(path.dirname(fileB), { recursive: true, force: true })
  const fourth = await scan({ roots: [dir] })
  assert.deepEqual(fourth.cache, { hits: 1, misses: 0, entries: 1 })
})

// Optional integration check: runs only where real session logs exist.
const realRoots = defaultSessionRoots()
const hasRealData = listSessionLogs(realRoots).length > 0

test('scans real session logs when present', { skip: !hasRealData && 'no session logs on this machine' }, () => {
  const { sessions, errors } = scanSessions({ roots: realRoots })
  assert.ok(sessions.length > 0)
  assert.ok(sessions.some((s) => s.events.length > 0))
  assert.equal(errors.length, 0)
})
