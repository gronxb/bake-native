import { Toggle, Tooltip, TooltipContent } from '../controls/messages';
import { Check } from 'lucide-react';
export function ReadToggle() {
  return (
    <Tooltip>
      <Toggle aria-label="Mark as read">
        <Check size={16} />
      </Toggle>
      <TooltipContent>Mark as read</TooltipContent>
    </Tooltip>
  );
}
