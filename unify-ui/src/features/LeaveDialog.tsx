import { Button } from 'antd'
import { Dialog } from './Controls'

type Props = { name: string, open: boolean, save: () => void, discard: () => void, stay: () => void }

/** Replacing a pipeline with unapplied edits needs a decision. Escape keeps the current pipeline. */
export function LeaveDialog({ name, open, save, discard, stay }: Props) {
  return <Dialog title={'Save your edits to ' + (name || 'this pipeline') + '?'} open={open} close={stay} footer={<>
    <Button onClick={stay}>Stay here</Button>
    <Button danger onClick={discard}>Discard edits</Button>
    <Button type="primary" onClick={save}>Save draft and continue</Button>
  </>}>
    <p>You have edits that are not in the workspace draft yet.</p>
  </Dialog>
}
