import { mint } from '../card-motion';
import { Tool } from '../home/play';

const colors = { ink: '#104e55', light: mint, danger: '#a02f22', coral: '#ffac97' };

export function InlineAction({
  title,
  label = title,
  icon,
  tone = 'ink',
  disabled,
  act,
}: {
  title: string;
  label?: string;
  icon?: string;
  tone?: keyof typeof colors;
  disabled?: boolean;
  act: () => void;
}) {
  return (
    <Tool
      start
      label={label}
      caption={title}
      symbol={icon}
      color={colors[tone]}
      disabled={disabled}
      act={act}
    />
  );
}
