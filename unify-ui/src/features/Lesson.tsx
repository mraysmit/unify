import { Button } from 'antd'
import { useRef, useState } from 'react'
import type { Sample, Selection } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'
import { utf8 } from './BundleExchange'
import { Dialog } from './Controls'
import { FirstPipelineCourse } from './FirstPipelineCourse'
import { downloadFile, SampleTable } from './Results'

export function Lesson({ client, scope, open, close }: {
  client: Workbench['client'], scope: Selection, open: boolean, close: () => void
}) {
  const controller = useRef<AbortController>()
  const [result, display] = useState<Sample>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [course, setCourse] = useState(false)
  const [step, advance] = useState(0)
  async function practice(mode: 'watch' | 'files' | 'load' | 'compare', file?: File) {
    const current = new AbortController()
    controller.current = current
    wait(true)
    warn('')
    try {
      const input = file && await utf8(file, 262144)
      current.signal.throwIfAborted()
      if (mode === 'compare') {
        if (!input || !result?.prepared || input !== result.prepared) {
          warn('Select the unchanged JSON you downloaded from this preview.')
          return
        }
        advance(3)
        return
      }
      const lesson = await client.lesson(scope, current.signal, input)
      if (mode === 'files') {
        display(undefined)
        downloadFile('holdings.csv', lesson.csv, 'text/csv')
        advance(1)
      } else {
        display(lesson.preview)
        advance(2)
      }
    } catch {
      if (!current.signal.aborted) warn(file ? 'Use the original holdings.csv file and try again.' : 'Lesson unavailable. Try again.')
    } finally { if (!current.signal.aborted) wait(false) }
  }
  function leave() {
    setCourse(false)
    controller.current?.abort()
    wait(false)
    display(undefined)
    warn('')
    advance(0)
    close()
  }
  if (course && open) return <FirstPipelineCourse positions={client.positions} scope={scope} close={leave} />
  return <Dialog wide title="Convert holdings to USD" open={open} close={leave} footer={<Button onClick={leave}>Exit lesson</Button>}>
      <p>This exercise uses sample files. Your pipeline and live destinations stay unchanged.</p>
      <p>Multiply units by price, then apply the exchange rate. For B, 3 × 5 × 1.2 gives 18 USD.</p>
      <div className="row">
        <Button disabled={busy} onClick={() => setCourse(true)}>First pipeline course</Button>
        <Button type="primary" disabled={busy} onClick={() => practice('watch')}>Watch</Button>
        <Button disabled={busy} onClick={() => practice('files')}>Get lesson files</Button>
      </div>
      {busy && <p className="hint" role="status">Checking the lesson…</p>}
      {error && <p className="failure" role="alert">{error}</p>}
      {step === 1 && <label>Follow along · Open holdings.csv<input disabled={busy} type="file" accept=".csv" onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void practice('load', file)
      }} /></label>}
      {result && <>
        <p>Check all 12 results and download the preview. Then reopen the JSON below.</p>
        <SampleTable sample={result} name="Converted holdings" />
        <label>Reopen lesson JSON<input type="file" accept=".json" disabled={busy} onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void practice('compare', file)
        }} /></label>
        {step === 3 && <p className="notice" role="status">Lesson complete · 12 records matched.</p>}
      </>}
  </Dialog>
}
