import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { dismissConflict, watchConflict, type ConflictNote } from './conflicts';

/** Last write wins for the surveyor's own fields; when the server copy had changed, this says so instead of staying silent. */
export function ConflictBanner({ jobRef }: Readonly<{ jobRef: string }>) {
  const [note, setNote] = useState<ConflictNote>();
  useEffect(() => {
    const subscription = watchConflict(jobRef).subscribe({ next: setNote, error: () => undefined });
    return () => subscription.unsubscribe();
  }, [jobRef]);
  if (!note) return null;
  return (
    <Callout tone="warning">
      {note.message}{' '}
      <Button type="button" variant="ghost" onClick={() => void dismissConflict(jobRef)}>Dismiss</Button>
    </Callout>
  );
}
