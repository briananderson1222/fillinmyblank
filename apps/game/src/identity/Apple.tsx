import { Button } from '../home/play';

export function Apple({ act, disabled }: { act: () => void; disabled: boolean }) {
  return <Button title="Continue with Apple" color="#fff" act={act} disabled={disabled} />;
}
